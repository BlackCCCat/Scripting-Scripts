import { ipv4, validMac, type Mac } from './pairing'

const slot = 'awake.ssh.v2'

export type Login = {
  tail: string
  user: string
  password: string
}

export type Config = Login & { mac: Mac }

export function problem(c: Login): string {
  if (!ipv4(c.tail) || !/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(c.tail))
    return '请输入 Tailscale IPv4（100.64–100.127）。'
  if (typeof c.user !== 'string' || !c.user || /[\s\0]/.test(c.user))
    return '请输入 Mac 账户短名称。'
  if (typeof c.password !== 'string' || !c.password || c.password.includes('\0'))
    return '请输入登录密码。'
  return ''
}

export function load(): Config | null {
  try {
    const c = JSON.parse(Keychain.get(slot, { synchronizable: false }) ?? 'null')
    return c && validMac(c.mac) && !problem(c) ? c : null
  } catch {
    return null
  }
}

export function configured(): boolean {
  return load() !== null
}

export function saveCredentials(config: Config): boolean {
  return Keychain.set(slot, JSON.stringify(config), {
    synchronizable: false,
    accessibility: 'unlocked_this_device',
  })
}
