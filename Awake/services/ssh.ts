import { load, type Config } from './credentials'
import { paired, type Mac } from './pairing'

let line = '尚未连接'

export function route(): string {
  return line
}

export function resetRoute(): void {
  line = '尚未连接'
}

async function close(client: SSHClient) {
  try {
    await client.close()
  } catch {
    // Never mask the execution result.
  }
}

// SDK has no connect cancellation. A late client can only be closed.
function bounded(pending: Promise<SSHClient>, ms: number): Promise<SSHClient> {
  return new Promise((resolve, reject) => {
    let expired = false
    const timer = setTimeout(() => {
      expired = true
      reject(Error('连接超时'))
    }, ms)
    pending.then(
      (client) => {
        clearTimeout(timer)
        if (expired) void close(client)
        else resolve(client)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

async function run(
  c: Config,
  latest: Mac | null,
  command: string,
  connect: (host: string, pin: string) => Promise<SSHClient>,
): Promise<string> {
  const mac = latest?.hostKey === c.mac.hostKey ? latest : c.mac
  let client: SSHClient | undefined
  for (const host of new Set([mac.name, ...mac.ips, c.tail])) {
    const tail = host === c.tail
    const label = `${tail ? 'Tailscale' : '局域网'} · ${host}`
    line = '连接中 · ' + label
    try {
      client = await bounded(connect(host, c.mac.hostKey), tail ? 12000 : 2500)
    } catch {
      continue
    }
    line = label
    break
  }
  if (!client) {
    line = '连接失败'
    throw Error('局域网和 Tailscale 均未连接，请检查网络、SSH 主机公钥和登录凭据。')
  }
  // No retry beyond this point, even if the transport loses the response.
  try {
    return await client.executeCommand(command, {
      encoding: 'utf8',
      includeStderr: true,
      inShell: false,
    })
  } finally {
    await close(client)
  }
}

export async function remote(command: string): Promise<string> {
  if (!command.trim() || command.includes('\0')) throw Error('命令不能为空或包含 NUL。')
  const c = load()
  if (!c) throw Error('SSH 未配置或本机钥匙串不可用。')
  return run(c, paired(), command, (host, pin) =>
    SSHClient.connect({
      host,
      port: 22,
      trustedHostKeys: [pin],
      reconnect: 'never',
      authenticationMethod: SSHAuthenticationMethod.passwordBased(c.user, c.password),
    }),
  )
}
