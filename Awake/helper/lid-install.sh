#!/bin/sh
set -eu
export PATH=/usr/bin:/bin:/usr/sbin:/sbin LC_ALL=C
umask 077
name=local.awake.lid
base=/var/db/$name
plist=/Library/LaunchDaemons/$name.plist
fail() { echo "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail 'Use sudo /bin/sh lid-install.sh install|uninstall'
missing() { [ ! -e "$1" ] && [ ! -L "$1" ]; }
check() { [ ! -L "$1" ] && [ "$(stat -f '%u:%Lp' "$1")" = "$2" ] || fail "Unexpected ownership or mode: $1"; }
layout() {
  check "$base" 0:755
  cd "$base"
  check private 0:700
  check private/service.pl 0:600
  [ -d private ] && [ -f private/service.pl ] && [ ! -L inbox ] && [ -d inbox ] || fail 'Unexpected installation'
}
inactive() {
  missing active && missing private/restore-zero && missing private/stop || fail '请先关闭合盖保活并等待恢复，再升级'
}
mkdir "$base.installing" || fail 'Installation busy'
stage=$base.installing
cleanup() {
  rm -f "$stage/service.pl" "$stage/job.plist" "$stage/v2" "$stage/old"
  rmdir "$stage"
}
trap cleanup EXIT
case ${1-} in
uninstall)
  layout
  : > private/stop
  if launchctl print system/$name >/dev/null 2>&1; then
    launchctl bootout system/$name
  fi
  /usr/bin/perl -T private/service.pl restore || fail 'Recovery failed; retry uninstall'
  rmdir inbox || fail 'Empty inbox as its owner and retry uninstall'
  rm -f "$plist" v2 private/active.tmp
  rm -f private/service.pl private/lock private/stop
  rmdir private
  cd /
  rmdir "$base"
  exit 0;;
install) ;;
*) fail 'Specify install or uninstall';;
esac
case ${SUDO_UID-} in ''|0*|*[!0-9]*) fail 'Run via sudo as the intended user';; esac
upgrade=0
if missing "$base"; then
  missing "$plist" || fail 'Existing plist'
  if launchctl print system/$name >/dev/null 2>&1; then fail 'Already loaded'; fi
  mkdir "$base"
  cd "$base"
  mkdir private inbox
  chmod 700 private inbox
else
  layout
  check inbox "$SUDO_UID:700"
  check "$plist" 0:644
  [ -f "$plist" ] && missing v2 || fail 'Not a legacy installation'
  inactive
  legacy=ecdddb8d83f7a44665de299e39f22dd823bd74712180784c88800f57ec289b4a
  [ "$(shasum -a 256 < private/service.pl)" = "$legacy  -" ] || fail 'Unknown legacy service'
  upgrade=1
fi
cat > "$stage/service.pl" <<'PERL'
use strict;
use warnings;
use Fcntl qw(:flock);
use Time::HiRes qw(clock_gettime CLOCK_MONOTONIC time sleep);
%ENV = (PATH => '/usr/bin:/bin', LC_ALL => 'C');
umask 0077;
chdir '/var/db/local.awake.lid' or die $!;
open my $lock, '>>', 'private/lock' or die $!;
flock $lock, LOCK_EX or die $!;
my $owned = 'private/restore-zero';
my $stop = 0;
$SIG{TERM} = $SIG{INT} = sub { $stop = 1 };
sub ac {
    my $s = `/usr/bin/pmset -g batt`;
    return !$? && $s =~ /^Now drawing from 'AC Power'\s*$/m;
}
sub state {
    my $s = `/usr/bin/pmset -g`;
    return -1 if $?;
    my @lines = grep { /^\s*SleepDisabled\b/ } split /\n/, $s;
    return @lines == 1 && $lines[0] =~ /^\s*SleepDisabled\s+([01])\s*$/ ? $1 : -1;
}
sub restore {
    if (-e $owned) {
        if (state() != 0) {
            system('/usr/bin/pmset','disablesleep','0') == 0 or return 0;
            return 0 unless state() == 0;
        }
        unlink $owned or return 0;
    }
    return !-e 'active' || unlink 'active';
}
my ($wall, $mono);
sub expired {
    return $wall && (time() >= $wall || clock_gettime(CLOCK_MONOTONIC) >= $mono);
}
sub enable {
    return 0 unless ac() && state() == 0;
    open my $f, '>', $owned or return 0;
    close $f or return 0;
    system('/bin/sync') == 0 or return 0;
    return 0 if $stop || -e 'private/stop' || expired();
    system('/usr/bin/pmset','disablesleep','1') == 0 or return 0;
    return 0 unless state() == 1 && ac() && !expired();
    my $tmp = 'private/active.tmp';
    open my $a, '>', $tmp or return 0;
    print {$a} "$wall\n" or return 0;
    close $a or return 0;
    chmod 0644, $tmp or return 0;
    return rename $tmp, 'active';
}
# Only untainted, anchored names reach unlink. Never read request contents.
sub requests {
    opendir my $dir, 'inbox' or return (undef, 1, 1);
    my ($on, $count, $bad) = (undef, 0, 0);
    while (1) {
        $! = 0;
        my $name = readdir $dir;
        if (!defined $name) { $bad = 1 if $!; last }
        if (++$count > 1024) { $bad = 1; last }
        next unless $name =~ /\Aon-(0|[1-9][0-9]{0,9})\z/;
        my $end = $1;
        my $path = "inbox/on-$end";
        my $regular = !-l $path && -f _;
        unless (unlink $path) { $bad = 1; next }
        next unless $regular;
        my $now = time();
        next if $end && ($end <= $now || $end > $now + 14400);
        $bad = 1 if defined $on;
        $on = $end;
    }
    closedir $dir;
    my $off = unlink('inbox/off') || !$!{ENOENT};
    return ($on, $off || $bad, $bad);
}
if (@ARGV) { exit(restore() ? 0 : 1) }
my $recover = 1;
while (!$stop && !-e 'private/stop') {
    my ($on, $off, $bad) = requests();
    if (defined $wall) {
        $recover = $off || expired() || !ac() || state() != 1;
    } elsif (!$recover && defined($on) && !$off) {
        my $now = time();
        next if $on && ($on <= $now || $on > $now + 14400);
        $wall = $on;
        $mono = clock_gettime(CLOCK_MONOTONIC) + ($on - $now);
        $recover = !enable();
    }
    if ($recover) {
        undef $wall;
        $recover = !restore() || $bad;
    }
    sleep 0.75 unless $stop;
}
exit(restore() ? 0 : 1);
PERL
/usr/bin/perl -T -c "$stage/service.pl"
cat > "$stage/job.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>local.awake.lid</string>
<key>ProgramArguments</key><array>
<string>/usr/bin/perl</string><string>-T</string>
<string>/var/db/local.awake.lid/private/service.pl</string>
</array>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>ThrottleInterval</key><integer>1</integer>
</dict></plist>
PLIST
plutil -lint "$stage/job.plist"
printf '2\n' > "$stage/v2"
chown root:wheel "$stage/service.pl" "$stage/job.plist" "$stage/v2"
chmod 644 "$stage/job.plist" "$stage/v2"
if [ "$upgrade" = 1 ]; then
  cmp -s "$stage/job.plist" "$plist" || fail 'Unknown legacy plist'
  rm "$stage/job.plist"
  inactive
  loaded=0
  if launchctl print system/$name >/dev/null 2>&1; then
    loaded=1
    launchctl bootout system/$name
  fi
  rollback() {
    set +e
    rm -f v2
    if [ -f "$stage/old" ]; then mv -f "$stage/old" private/service.pl; fi
    if [ "$loaded" = 1 ]; then launchctl bootstrap system "$plist"; fi
    cleanup
  }
  trap rollback EXIT
  /usr/bin/perl -T "$stage/service.pl" restore || fail 'Recovery failed'
  inactive
  ln private/service.pl "$stage/old"
else
  chown root:wheel . private
  chmod 755 .
  chown "$SUDO_UID" inbox
  mv "$stage/job.plist" "$plist"
fi
mv "$stage/service.pl" private/service.pl
mv "$stage/v2" v2
launchctl bootstrap system "$plist"
trap cleanup EXIT
