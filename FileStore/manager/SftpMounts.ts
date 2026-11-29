const MOUNTS_KEY = "FileStore_SftpMounts"
const DIRECT_TIMEOUT = 4500
const mountListeners = new Set<() => void>()
let choosingConnection: Promise<Tailscale.Connection | null> | undefined

export interface SftpTarget {
  host: string
  port: number
  username: string
  hostKey?: string
  tailscaleHost?: string
}

export interface SftpMount extends SftpTarget {
  id: string
  name: string
  root: string
  tailscaleConnectionId?: string
  connectionRevision?: string
}

export function getSftpMounts(): SftpMount[] {
  return Storage.get<SftpMount[]>(MOUNTS_KEY) ?? []
}

export function onSftpMountsChanged(listener: () => void): () => void {
  mountListeners.add(listener)
  return () => { mountListeners.delete(listener) }
}

function credentialKey(id: string): string {
  return `FileStore_Sftp_${id}`
}

export function getSavedSftpPassword(id: string): string | null {
  return Keychain.get(credentialKey(id))
}

export function saveSftpMount(mount: SftpMount, password?: string | null, editing = false): void {
  const mounts = getSftpMounts()
  if (editing && !mounts.some(item => item.id === mount.id)) throw new Error("此 SFTP 目录已取消挂载")
  if (mounts.some(item =>
    (!editing || item.id !== mount.id) &&
    item.host.toLowerCase() === mount.host.toLowerCase() &&
    item.port === mount.port && item.username === mount.username && item.root === mount.root
  )) throw new Error("此 SFTP 目录已挂载")

  const key = credentialKey(mount.id)
  const previousPassword = password === undefined ? undefined : getSavedSftpPassword(mount.id)
  const changePassword = password !== previousPassword
  if (changePassword) {
    const saved = password == null ? Keychain.remove(key) : Keychain.set(key, password)
    if (!saved) throw new Error("无法更新钥匙串密码")
  }
  try {
    const next = editing ? mounts.map(item => item.id === mount.id ? mount : item) : [...mounts, mount]
    if (!Storage.set(MOUNTS_KEY, next)) throw new Error("无法保存 SFTP 目录")
  } catch (error) {
    if (changePassword) {
      const restored = previousPassword == null ? Keychain.remove(key) : Keychain.set(key, previousPassword)
      if (!restored) throw new Error("保存 SFTP 目录失败，无法恢复原钥匙串记录")
    }
    throw error
  }
  for (const listener of mountListeners) listener()
}

export function removeSftpMount(id: string): void {
  if (!Storage.set(MOUNTS_KEY, getSftpMounts().filter(item => item.id !== id))) {
    throw new Error("无法移除挂载")
  }
  Keychain.remove(credentialKey(id))
  for (const listener of mountListeners) listener()
}

export function rememberSftpHostKey(id: string, hostKey: string): void {
  const mounts = getSftpMounts()
  if (!mounts.some(item => item.id === id && !item.hostKey)) return
  if (!Storage.set(MOUNTS_KEY, mounts.map(item => item.id === id && !item.hostKey ? { ...item, hostKey } : item))) {
    throw new Error("无法保存已确认的服务器公钥")
  }
  for (const listener of mountListeners) listener()
}

export function parseSftpHostKey(value: string): string | undefined {
  const [type, key] = value.trim().split(/\s+/)
  if (/^(ssh-(ed25519|rsa)|ecdsa-sha2-nistp(256|384|521))$/.test(type) && /^[A-Za-z0-9+/]+={0,2}$/.test(key ?? "")) {
    return `${type} ${key}`
  }
}

export async function getSftpPassword(mount: SftpMount): Promise<string | null> {
  return getSavedSftpPassword(mount.id) ?? await Dialog.prompt({
    title: "SFTP 密码",
    message: `${mount.username}@${mount.host}`,
    obscureText: true,
    confirmLabel: "连接",
    cancelLabel: "取消",
  })
}

function canReachDirectly(host: string, port: number): Promise<boolean> {
  let net: typeof import("node:net")
  try {
    net = require("node:net")
  } catch {
    // shortcut: 较旧的 Scripting 只尝试直连，更新 App 后可检测端口并回退。
    return Promise.resolve(true)
  }
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port })
    const timeout = setTimeout(() => finish(false), DIRECT_TIMEOUT)
    let settled = false
    function finish(reachable: boolean) {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      resolve(reachable)
      socket.destroy()
    }
    socket.once("connect", () => finish(true))
    socket.once("close", () => finish(false))
    socket.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ERR_PRO_REQUIRED") {
        reject(new Error("SFTP 需要 Scripting Pro"))
      }
      finish(false)
    })
  })
}

async function confirmDirectHostKey(host: string, port: number, isActive: () => boolean): Promise<string> {
  // 仅允许地址参数；探测使用临时 known_hosts，且不使用真实账户或任何登录凭据。
  if (!/^[\w.:%-]+$/.test(host) || host.startsWith("-") || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("SFTP 地址或端口无效")
  }
  const folder = `${FileManager.temporaryDirectory}/filestore-ssh-${UUID.string()}`
  await FileManager.createDirectory(folder)
  let hostKey: string | undefined
  try {
    const result = await Shell.run(
      "ssh -F /dev/null -nNT -oBatchMode=yes -oPreferredAuthentications=none -oIdentityAgent=none " +
      "-oStrictHostKeyChecking=accept-new -oUserKnownHostsFile=./known_hosts -oGlobalKnownHostsFile=/dev/null " +
      `-oUpdateHostKeys=no -oHashKnownHosts=no -oConnectTimeout=5 -p ${port} -l filestore-host-check -- ${host}`,
      { cwd: folder, timeout: 6 },
    )
    if (!result.cancelled) {
      const knownHosts = await FileManager.readAsString(`${folder}/known_hosts`)
      hostKey = knownHosts.split(/\r?\n/)
        .map(line => parseSftpHostKey(line.trim().split(/\s+/).slice(1).join(" ")))
        .find(key => key != null)
    }
  } catch {
    // 部分宿主版本的内置 SSH 不支持免认证探测。
  } finally {
    await FileManager.remove(folder).catch(() => {})
  }
  const keyData = hostKey ? Data.fromBase64String(hostKey.split(" ")[1]) : null
  if (!hostKey || !keyData) throw new Error("无法自动取得服务器指纹，可在「高级设置」中粘贴已核对的 SSH 主机公钥。")
  const fingerprint = "SHA256:" + Crypto.sha256(keyData).toBase64String().replace(/=+$/, "")
  if (!isActive() || !await Dialog.confirm({
    title: "确认 SSH 服务器指纹",
    message: `${host}（端口 ${port}）\n\n${fingerprint}\n\n请与服务器上的指纹核对，确认后才会发送登录密码。`,
    confirmLabel: "信任并连接",
    cancelLabel: "取消",
  }) || !isActive()) throw new Error("已取消连接")
  return hostKey
}

export interface SftpConnection {
  client: SFTPClient
  hostKey?: string
  tailscaleConnectionId?: string
  close: () => Promise<void>
}

export async function connectSftp(
  target: SftpTarget,
  password: string | (() => Promise<string | null>),
  savedConnectionId?: string,
  onFallback?: () => void,
  isActive = () => true,
): Promise<SftpConnection> {
  if (typeof SSHClient === "undefined") throw new Error("当前 Scripting 版本不支持 SFTP")

  let session: Tailscale.Session | undefined
  let ssh: SSHClient | undefined
  let client: SFTPClient | undefined
  let connectionId: string | undefined
  let hostKey = target.hostKey
  let closing: Promise<void> | undefined
  const close = () => closing ??= (async () => {
    await client?.close().catch(() => {})
    await ssh?.close().catch(() => {})
    await session?.close().catch(() => {})
  })()
  try {
    const direct = await canReachDirectly(target.host, target.port)
    if (!isActive()) throw new Error("已取消连接")
    if (!direct) {
      if (typeof Tailscale === "undefined") throw new Error("直连端口不可达，当前 Scripting 版本没有应用内 Tailscale")
      onFallback?.()
      if (savedConnectionId) {
        connectionId = savedConnectionId
      } else {
        choosingConnection ??= Tailscale.selectConnection().finally(() => { choosingConnection = undefined })
        connectionId = (await choosingConnection)?.id
      }
      if (!connectionId) throw new Error("直连端口不可达。请在 Scripting 的「应用内 Tailscale」登录并选择连接。")
      if (!isActive()) throw new Error("已取消连接")
      session = await Tailscale.open({ connectionId })
    }

    const host = direct ? target.host : target.tailscaleHost ?? target.host
    if (direct && !hostKey) hostKey = await confirmDirectHostKey(host, target.port, isActive)
    if (!isActive()) throw new Error("已取消连接")
    if (hostKey) {
      const secret = typeof password === "string" ? password : await password()
      if (secret == null || !isActive()) throw new Error("已取消连接")
      ssh = await SSHClient.connect({
        host,
        port: target.port,
        authenticationMethod: SSHAuthenticationMethod.passwordBased(target.username, secret),
        trustedHostKeys: [hostKey],
        tailscale: session,
        reconnect: "never",
      })
    } else if (session) {
      const service = (await session.getServices()).find(item =>
        (item.kind === "sshPassword" || item.kind === "sshEd25519" || item.kind === "sshRSA") &&
        item.host.toLowerCase() === host.toLowerCase() && item.port === target.port && item.username === target.username
      )
      if (!service) throw new Error("首次经应用内 Tailscale 连接，请先在 Scripting 的「服务认证」中保存并核对这个 SSH 服务，或在「高级设置」填写已核对的公钥。")
      if (!isActive()) throw new Error("已取消连接")
      ssh = await SSHClient.connect({ tailscale: session, serviceId: service.id })
    } else {
      throw new Error("尚未核对服务器身份")
    }
    client = await ssh.openSFTP()
    return { client, hostKey, tailscaleConnectionId: connectionId, close }
  } catch (error) {
    await close()
    throw error
  }
}
