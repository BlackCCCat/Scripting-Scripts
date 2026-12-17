const slot = 'awake.mac.v1'
const sync = { synchronizable: true }

export type Mac = {
  displayName?: string
  name: string
  ips: string[]
  hostKey: string
}

export function ipv4(ip: string): boolean {
  return (
    typeof ip === 'string' &&
    ip.split('.').length === 4 &&
    ip.split('.').every((s) => /^(0|[1-9]\d{0,2})$/.test(s) && +s <= 255)
  )
}

function lan(ip: string): boolean {
  return ipv4(ip) && /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(ip)
}

export function validMac(m: any): m is Mac {
  // OpenSSH wire format: string 'ssh-ed25519', uint32 32, 32 bytes.
  return (
    !!m &&
    typeof m.name === 'string' &&
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.local$/i.test(m.name) &&
    Array.isArray(m.ips) &&
    m.ips.length <= 3 &&
    m.ips.every(lan) &&
    typeof m.hostKey === 'string' &&
    /^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-P][A-Za-z0-9+/]{42}$/.test(m.hostKey)
  )
}

export function paired(): Mac | null {
  try {
    const m = JSON.parse(Keychain.get(slot, sync) ?? 'null')
    if (!validMac(m)) return null
    return {
      displayName: typeof m.displayName === 'string' ? m.displayName : undefined,
      name: m.name,
      ips: m.ips,
      hostKey: m.hostKey,
    }
  } catch {
    return null
  }
}

export function parseMac(output: string): Mac {
  const [label, key, ...addresses] = output.trim().split(/\r?\n/)
  const displayName = addresses
    .find((a) => a.startsWith('DISPLAY:'))
    ?.slice(8)
    .trim()
  const m = {
    displayName,
    name: label + '.local',
    ips: [...new Set(addresses.filter(lan))].slice(0, 3),
    hostKey: (key || '').trim().split(/\s+/).slice(0, 2).join(' '),
  }
  if (!validMac(m)) throw Error('Mac 本地主机名或 Ed25519 主机公钥无效。')
  return m
}

export async function publish(): Promise<void> {
  const r = await Shell.run(
    `set -e
/usr/sbin/scutil --get LocalHostName
key=$(/bin/cat /etc/ssh/ssh_host_ed25519_key.pub)
printf '%s\\n' "$key"
printf 'DISPLAY:'; /usr/sbin/scutil --get ComputerName 2>/dev/null || echo Mac
/sbin/ifconfig -a | /usr/bin/awk '/^[^[:space:]]/ {ok=($1 ~ /^en[0-9]+:$/)} ok && $1=="inet" {print $2}'`,
    { timeout: 5 },
  )
  if (r.exitCode !== 0 || r.timedOut || r.cancelled) {
    throw Error('无法读取 Mac 配对信息，请检查远程登录和 Shell 权限。')
  }
  const value = JSON.stringify(parseMac(r.output))
  if (Keychain.get(slot, sync) === value) return
  if (!Keychain.set(slot, value, sync)) throw Error('无法写入 iCloud 钥匙串。')
}
