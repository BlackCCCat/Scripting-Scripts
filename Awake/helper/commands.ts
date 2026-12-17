import type { Action } from '../shared/types'
import { DURATIONS, LOW_BATTERY_THRESHOLD } from '../shared/constants'
// 只接受应用内动作和白名单时长，不拼接用户输入。
const worker = `
export PATH=/usr/bin:/bin
mode=$1; end=$2
caffeinate "$mode" -w $$ &
child=$!
trap 'kill "$child" 2>/dev/null || :' EXIT
trap 'exit' TERM INT
while kill -0 "$child" 2>/dev/null; do
  now=$(date +%s)
  if [ "$end" -gt 0 ] && [ "$now" -ge "$end" ]; then exit; fi
  pmset -g batt | awk '/Battery Power/{b=1} /%/{if(b && match($0,/[0-9]+%/) && substr($0,RSTART,RLENGTH-1)+0<=${LOW_BATTERY_THRESHOLD}) exit 1}' || exit
  waitfor=20
  if [ "$end" -gt 0 ] && [ $((end-now)) -lt 20 ]; then waitfor=$((end-now)); fi
  sleep "$waitfor" & wait $!
done`
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/\$/g, '\\$')

export function command(action: Action = 'status', minutes = 60, keep = false) {
  if (
    !['duration', 'status', 'idle', 'screen', 'stop', 'on', 'off'].includes(action) ||
    !DURATIONS.includes(minutes)
  )
    throw Error('无效操作')
  const body = `
export PATH=/usr/bin:/bin LC_ALL=C
umask 077
fail(){ echo "AWERR $*"; exit 1; }
a=${action}; seconds=${minutes * 60}
label=local.scripting.awake.session
domain=gui/$(id -u); job=$domain/$label
base="$HOME/Library/Application Support/$label"
lid=/var/db/local.awake.lid
launchctl print "$domain" >/dev/null 2>&1 || fail '请用已登录 Mac 桌面的账号连接'
if [ "$a" != status ]; then
 mkdir -p "$base" || fail '无法创建目录'
 mkdir "$base/lock" 2>/dev/null || fail '操作中，请稍后再试'
 trap 'rmdir "$base/lock" 2>/dev/null || :' EXIT
fi
pref=60
if [ -f "$base/minutes" ]; then read pref < "$base/minutes"; fi
case $pref in 0|30|60|120|240) ;; *) pref=60;; esac
seconds=$((pref*60))
v=1; [ -f "$lid/v2" ] && v=2
case $a in
duration)
 pref=${minutes}
 echo "$pref" > "$base/minutes.tmp" && mv -f "$base/minutes.tmp" "$base/minutes" || fail '时长保存失败';;
on|off)
 req=$lid/inbox/$a
 if [ "$a" = on ]; then
  [ $v = 2 ] || fail '请先在 Mac 升级合盖组件'
  untilTime=0
  if launchctl print "$job" 2>/dev/null | grep -q 'state = running'; then
   read prev untilTime < "$base/session" || fail '请刷新会话'
  elif [ $seconds -gt 0 ]; then untilTime=$(($(date +%s)+seconds)); fi
  case "$untilTime" in ''|*[!0-9]*) fail '时间无效';; esac
  req=$lid/inbox/on-$untilTime
 fi
 [ -w "$lid/inbox" ] && touch "$req" || fail '请先安装合盖组件'
 n=0
 while [ $n -lt 44 ]; do
  sleep 0.15; n=$((n+1))
  [ -e "$req" ] && continue
  if [ "$a" = on ]; then [ -f "$lid/active" ] && break; else [ ! -f "$lid/active" ] && break; fi
 done
 if [ -e "$req" ]; then rm -f "$req"; fail '组件未响应，请刷新核实'; fi
 ;;
idle|screen|stop)
 old=0
 if [ ${keep ? 1 : 0} = 1 ]; then
  read prev old < "$base/session" || fail '请刷新会话'
  case "$old" in ''|*[!0-9]*) fail '计时状态无效';; esac
  launchctl print "$job" | grep -q 'state = running' || fail '会话已结束，请刷新'
 fi
 if launchctl print "$job" >/dev/null 2>&1; then launchctl bootout "$job" || fail '结束失败'; for n in 1 2 3 4 5 6 7 8 9 10 11 12; do sleep 0.1; launchctl print "$job" >/dev/null 2>&1 || break; done; fi
 if [ "$a" != stop ]; then
 mode=-i; [ "$a" = screen ] && mode=-di
 end=0; [ $seconds -gt 0 ] && end=$(($(date +%s)+seconds))
 if [ ${keep ? 1 : 0} = 1 ]; then end=$old; elif [ $v = 2 ] && [ -f "$lid/active" ]; then
  end=$(cat "$lid/active"); case "$end" in ''|*[!0-9]*) fail '合盖时间不可用';; esac
 fi
 cat > "$base/task.plist" <<XML
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>Label</key><string>$label</string>
<key>ExitTimeOut</key><integer>1</integer><key>RunAtLoad</key><true/><key>ProgramArguments</key><array>
<string>/bin/sh</string><string>-c</string><string>${worker}</string>
<string>awake</string><string>$mode</string><string>$end</string></array></dict></plist>
XML
 echo "$a $end" > "$base/session" || fail '不能保存状态'
 launchctl bootstrap "$domain" "$base/task.plist" 2>/dev/null || { sleep 1; launchctl bootstrap "$domain" "$base/task.plist"; } || fail 'launchd 启动失败'
 for n in 1 2 3 4 5 6; do sleep 0.1; launchctl print "$job" 2>/dev/null | grep -q 'state = running' && break; done
 fi;;
esac
m=stop; end=0
if launchctl print "$job" 2>/dev/null | grep -q 'state = running'; then read m end < "$base/session" || fail '会话信息缺失'; fi
ready=0; service=missing
jobinfo=$(launchctl print system/local.awake.lid 2>/dev/null)
if [ -e /Library/LaunchDaemons/local.awake.lid.plist ] || [ -d "$lid" ] || [ -n "$jobinfo" ]; then
 service=partial
 if [ -f /Library/LaunchDaemons/local.awake.lid.plist ] && [ -d "$lid/inbox" ]; then
  service=stopped
  if echo "$jobinfo" | grep -Eq '^[[:space:]]*state = running$'; then
   service=denied
   if [ -w "$lid/inbox" ] && [ -x "$lid/inbox" ] && [ "$(stat -f %u "$lid/inbox")" = "$(id -u)" ]; then service=running; ready=1; fi
  fi
 fi
fi
echo "AWLID $service"
echo "AWPREF $pref $v $(cat "$lid/active" 2>/dev/null)"
owned=0; [ -f "$lid/active" ] && owned=1
disabled=$(pmset -g | awk '$1=="SleepDisabled"{print $2;exit}')
echo "AWSTATE $m $end $ready $owned "+"$disabled $(date +%s)"
/usr/sbin/scutil --get ComputerName 2>/dev/null || echo Mac
pmset -g batt
pmset -g assertions | awk '/pid [0-9]+[(]/ && /NoIdleSleepAssertion|Prevent(UserIdle)?(System|Display)Sleep/{sub(/^.*pid /,""); sub(/ named:.*/,"");print "SOURCE " $0}'
`
  return "/bin/sh -c '" + body.replace(/'/g, "'\\''") + "' 2>&1"
}
