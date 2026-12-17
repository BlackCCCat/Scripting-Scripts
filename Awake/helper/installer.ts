import { Script } from 'scripting'

const sha256 = '9c773801e273000eb1a1650d152ddea221224c35e34bef4a2f4cf6853ad5321f'
const quote = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'"

// 仅传递快照，不让管理员进程重新打开用户可写的路径。
const verify = `
digest=$(printf '%s' "$payload" | /usr/bin/base64 -D | /usr/bin/shasum -a 256)
[ "$digest" = '${sha256}  -' ] || { echo 'lid-install.sh SHA-256 校验失败' >&2; exit 1; }
`
const privileged = `set -eu
cd /
case "$1" in ''|0*|*[!0-9]*) exit 2;; esac
payload=$2
${verify}
printf '%s' "$payload" | /usr/bin/base64 -D | SUDO_UID="$1" /bin/sh -s -- install
`

const authorize = `on run argv
  set cmd to "/usr/bin/env -i PATH=/usr/bin:/bin:/usr/sbin:/sbin /bin/sh -c " & quoted form of (item 1 of argv) & " awake " & quoted form of (item 2 of argv) & " " & quoted form of (item 3 of argv)
  try
    do shell script cmd with administrator privileges
    return "installed"
  on error errMsg number errNum
    if errNum is -128 then return "cancelled"
    error errMsg number errNum
  end try
end run`

export async function install(): Promise<void> {
  const file = quote(`${Script.directory}/helper/lid-install.sh`)
  const cmd = `set -eu
[ -x /usr/bin/osascript ] || { echo '请在 Mac 本机安装' >&2; exit 1; }
owner=$(/usr/bin/id -u)
case "$owner" in ''|0*|*[!0-9]*) echo '当前用户 UID 无效' >&2; exit 1;; esac
payload=$(/usr/bin/base64 < ${file})
${verify}
base=/var/db/local.awake.lid
inbox=$base/inbox
v2() {
  [ ! -L "$base/v2" ] && [ -f "$base/v2" ] &&
  [ "$(/usr/bin/stat -f '%u:%Lp' "$base/v2")" = 0:644 ] && [ "$(/bin/cat "$base/v2")" = 2 ]
}
if ! v2; then
  if [ -d "$base" ]; then
    [ -d "$inbox" ] && [ ! -L "$inbox" ] && [ "$(/usr/bin/stat -f %u "$inbox")" = "$owner" ] || { echo '旧组件不完整或属于其他用户' >&2; exit 1; }
    [ ! -e "$base/active" ] || { echo '请先关闭旧版合盖保活，等待恢复后再升级' >&2; exit 1; }
  fi
result=$(/usr/bin/osascript -e ${quote(authorize)} ${quote(privileged)} "$owner" "$payload")
case "$result" in
  cancelled) exit 42;;
  installed) ;;
  *) echo '无法确认安装结果' >&2; exit 1;;
esac
fi
for attempt in 1 2 3 4 5; do
  /bin/sleep 1
  if v2 && [ ! -L "$inbox" ] && [ -d "$inbox" ] && [ -w "$inbox" ] && [ -x "$inbox" ] &&
     [ "$(/usr/bin/stat -f %u "$inbox")" = "$owner" ] &&
     /bin/launchctl print system/local.awake.lid 2>/dev/null | /usr/bin/grep -Eq '^[[:space:]]*state = running$'; then
    exit 0
  fi
done
echo '安装脚本已完成，但合盖服务未运行或当前用户无法访问 inbox' >&2
exit 1`
  const r = await Shell.run(cmd, { timeout: 120 })
  if (r.timedOut) throw Error('安装超时，请刷新检查服务状态')
  if (r.cancelled || r.exitCode === 42 || /\(-128\)/.test(r.output)) {
    throw Error('已取消安装')
  }
  if (r.exitCode !== 0) throw Error(r.output.trim().slice(-400) || '合盖组件安装失败')
}
