import { load, type Config } from './credentials'
import { paired } from './pairing'

let line = '尚未连接'
let live: SSHClient | undefined
let opening: Promise<SSHClient> | undefined
let generation = 0
const preference = 'awake.lastTail'
export function route() { return line }

async function close(client: SSHClient) {
  try { await client.close() } catch { /* 不覆盖操作结果 */ }
}
export function resetRoute() {
  generation++
  if (live) void close(live)
  live = undefined
  opening = undefined
  line = '尚未连接'
}

function dial(c: Config, token: number): Promise<SSHClient> {
  const latest = paired()
  const mac = latest?.hostKey === c.mac.hostKey ? latest : c.mac
  const lastTail = Storage.get<boolean>(preference) === true
  const hosts = [...new Set([mac.name, ...mac.ips, c.tail])]
  line = '正在连接'
  return new Promise((resolve, reject) => {
    let done = false
    let remaining = hosts.length
    const timers: number[] = []
    function finish() {
      done = true
      timers.forEach(t => clearTimeout(t))
    }
    function fail() {
      if (done) return
      finish()
      if (generation === token) line = '连接失败'
      reject(Error('无法连接 Mac，请检查网络、远程登录和配对信息。'))
    }
    timers.push(setTimeout(fail, 12500))
    hosts.forEach((host, i) => {
      const tail = host === c.tail
      const delay = tail ? (lastTail ? 0 : 350) : i * 180
      timers.push(setTimeout(async () => {
        if (done || generation !== token) return fail()
        try {
          const client = await SSHClient.connect({
            host, port: 22, trustedHostKeys: [c.mac.hostKey], reconnect: 'never',
            authenticationMethod: SSHAuthenticationMethod.passwordBased(c.user, c.password),
          })
          if (done || token !== generation) { void close(client); return fail() }
          finish()
          live = client
          line = `${tail ? 'Tailscale' : '局域网'} · ${host}`
          resolve(client)
          try { Storage.set(preference, tail) } catch { /* 仅为下次选路提示 */ }
        } catch { if (--remaining === 0) fail() }
      }, delay))
    })
  })
}

function session() {
  if (live) return Promise.resolve(live)
  if (opening) return opening
  const c = load()
  if (!c) throw Error('SSH 未配置或本机钥匙串不可用。')
  const token = generation
  opening = dial(c, token).finally(() => { if (generation === token) opening = undefined })
  return opening
}

export async function remote(command: string, readStatus = false): Promise<string> {
  if (!command.trim() || command.includes('\0')) throw Error('无效命令')
  const token = generation
  const reused = !!live
  const client = await session()
  if (token !== generation) throw Error('会话已关闭')
  let timer: number | undefined
  try {
    return await Promise.race([
      client.executeCommand(command, { encoding: 'utf8', includeStderr: true, inShell: false }),
      new Promise<string>((_, reject) => {
        timer = setTimeout(() => reject(Error('响应超时')), readStatus ? 5000 : 15000)
      }),
    ])
  } catch {
    if (client === live) {
      live = undefined
      line = '已断开'
      void close(client)
    }
    // 写操作可能已在 Mac 完成，即使没收到回执也不能再次发送。
    if (readStatus && reused && token === generation) return remote(command, false)
    throw Error('未收到 Mac 确认，请刷新核对状态。')
  } finally { if (timer !== undefined) clearTimeout(timer) }
}
