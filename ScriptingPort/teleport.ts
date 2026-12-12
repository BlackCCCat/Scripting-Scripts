export const modes = {
  lan: "局域网",
  app: "Scripting Tailscale",
  tailnet: "Tailscale",
} as const

export type Mode = keyof typeof modes

export interface DirectSSH {
  host: string
  port: number
  username: string
  hostKey: string
  name?: string
}

export interface Config {
  mode: Mode
  lan: DirectSSH
  tailnet: DirectSSH
  connectionId: string
  serviceId: string
  serviceName: string
  cliPath: string
  pythonPath: string
  deviceId: string
  deviceName: string
  remoteHost: string
  remotePort: number
}

export interface Point {
  latitude: number
  longitude: number
  name?: string
  address?: string
  icon?: string
  gps?: { latitude: number; longitude: number }
}

export interface Device {
  id: string
  name: string
  type: "physical"
  transport: string
  hardware_model?: string
  os_version?: string
  endpoint?: { host: string; port: number }
}

export interface SelfPhone {
  model: string
  version: string
  savedID: string
  tailnetIP?: string
}

export interface Session extends Point {
  udid: string
  device_name?: string
  status: string
  session_id?: string
  pid?: number
  started_at?: number
  sim_latitude?: number
  sim_longitude?: number
}

const blankSSH: DirectSSH = { host: "", port: 22, username: "", hostKey: "" }
const storageKey = "scriptingPort.config.v1"
const resultMarker = "SCRIPTINGPORT_EXIT="

export function loadConfig(): Config {
  const defaults: Config = {
    mode: "lan", lan: { ...blankSSH }, tailnet: { ...blankSSH },
    connectionId: "", serviceId: "", serviceName: "",
    cliPath: "~/.local/bin/teleport", pythonPath: "", deviceId: "", deviceName: "",
    remoteHost: "", remotePort: 49152,
  }
  return { ...defaults, ...Storage.get<Partial<Config>>(storageKey) }
}

export function saveConfig(config: Config, password: string): void {
  if (config.mode !== "app" && password && !Keychain.set(passwordKey(config[config.mode]), password)) {
    throw new Error("无法将 SSH 密码存入钥匙串。")
  }
  if (!Storage.set(storageKey, config)) throw new Error("无法保存连接设置。")
}

function passwordKey(ssh: DirectSSH): string {
  return "scriptingPort.ssh." + JSON.stringify([ssh.host.trim().toLowerCase(), ssh.port, ssh.username.trim()])
}

export function validPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535
}

export function isAddress(host: string): boolean {
  return /^[a-zA-Z0-9:][a-zA-Z0-9.:%-]*$/.test(host) && host.length <= 253
}

export function configError(config: Config, requireHostKey = true): string | undefined {
  const pathPattern = /^(~\/|\/)[^\x00-\x1f]+$/
  if (!pathPattern.test(config.cliPath)) return "请输入 Mac 上 Teleport CLI 的绝对路径，或以 ~/ 开头的路径。"
  if (config.pythonPath && !pathPattern.test(config.pythonPath)) return "请输入 Mac 上 Python 的绝对路径，或以 ~/ 开头的路径。"
  if (config.mode === "app") {
    if (!config.connectionId || !config.serviceId) return `请选择 ${modes.app} 的 SSH 服务。`
  } else {
    const { host, port, username, hostKey } = config[config.mode]
    if (!isAddress(host.trim()) || !validPort(port) || !username.trim()) return "请输入有效的 Mac 地址、SSH 端口和用户名。"
    if ((requireHostKey || hostKey.trim()) &&
      !/^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521))\s+[A-Za-z0-9+/]+={0,2}(?:\s+.*)?$/.test(hostKey.trim())) {
      return "请先核对 Mac 的 SSH 指纹，或填写已核对的公钥。"
    }
  }
  if (!validPort(config.remotePort) || config.remoteHost && (!isAddress(config.remoteHost) ||
    config.deviceId && !/^[a-zA-Z0-9][a-zA-Z0-9-]{0,79}$/.test(config.deviceId))) {
    return "请检查 RemotePairing 地址、端口或手动填写的配对标识。"
  }
}

export function savedModes(config: Config): Mode[] {
  return (Object.keys(modes) as Mode[]).filter(mode => !configError({ ...config, mode, remoteHost: "" }))
}

export function currentPhone(): SelfPhone | undefined {
  if (!Device.isiPhone && !Device.isiPad) return
  const model = Device.hardwareModel
  let interfaces: Record<string, Device.NetworkInterface[]> = {}
  try { interfaces = Device.networkInterfaces() } catch {}
  const tailnetIPs = new Set(Object.entries(interfaces)
    .filter(([name]) => /^(?:utun|tun)\d+$/.test(name))
    .flatMap(([, addresses]) => addresses)
    .filter(item => item.family === "IPv4" && /^100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+$/.test(item.address))
    .map(item => item.address))
  return {
    model,
    version: Device.systemVersion,
    savedID: Storage.get<string>(`scriptingPort.phone.${model}`) || "",
    tailnetIP: tailnetIPs.size === 1 ? [...tailnetIPs][0] : undefined,
  }
}

export function rememberPhone(config: Config, self: SelfPhone | undefined, device: Device) {
  if (self?.model && !config.deviceId && !config.remoteHost && self.savedID !== device.id) {
    Storage.set(`scriptingPort.phone.${self.model}`, device.id)
  }
}

export function isCoordinate(point: Point): boolean {
  return Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180
}

function shellQuote(value: string): string {
  return "'" + value.replace(/'/g, "'\"'\"'") + "'"
}

function shellPath(path: string): string {
  return path.startsWith("~/") ? '"$HOME"/' + shellQuote(path.slice(2)) : shellQuote(path)
}

export function cliCommand(path: string, args: string[], pythonPath = ""): string {
  const executable = pythonPath ? [shellPath(pythonPath), shellPath(path)] : [shellPath(path)]
  const invocation = [...executable, ...args.map(shellQuote)].join(" ")
  const isolated = '"$HOME/.teleport/scriptingport-venv/bin/python"'
  const run = !pythonPath && args.includes("--remote-pairing-host")
    ? `if [ -x ${isolated} ]; then ${isolated} ${invocation} 2>&1; else ${invocation} 2>&1; fi`
    : invocation + " 2>&1"
  const lines = [
    'export PATH="$HOME/.local/bin:$HOME/.pyenv/shims:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"',
    run,
    "code=$?",
    `printf '\\n${resultMarker}%s\\n' "$code"`,
  ]
  return "/bin/sh -c " + shellQuote(lines.join("\n"))
}

class TeleportCommandError extends Error {}

export function commandOutput(response: string): string {
  const match = /(?:^|\r?\n)SCRIPTINGPORT_EXIT=(\d+)\s*$/.exec(response)
  if (!match) throw new Error("Mac 未返回完整命令结果，操作状态未知。")
  const output = response.slice(0, match.index).trim()
  if (match[1] !== "0") throw new TeleportCommandError(output.slice(-1000) || `Teleport 退出状态 ${match[1]}`)
  return output
}

type Run = (args: string[]) => Promise<string>

export interface TeleportConnection {
  readonly connected: boolean
  run: Run
  close(): Promise<void>
}

export async function openTeleport(
  config: Config,
  { password, listing = false }: { password?: string; listing?: boolean } = {},
): Promise<TeleportConnection> {
  const error = configError(listing ? { ...config, remoteHost: "" } : config)
  if (error) throw new Error(error)
  let session: Tailscale.Session | undefined
  let client: SSHClient
  try {
    if (config.mode === "app") {
      if (typeof Tailscale === "undefined") throw new Error(`当前版本不支持 ${modes.app}。`)
      session = await Tailscale.open({ connectionId: config.connectionId })
      client = await SSHClient.connect({ tailscale: session, serviceId: config.serviceId })
    } else {
      const profile = config[config.mode]
      const secret = password || Keychain.get(passwordKey(profile))
      if (!secret) throw new Error("请在连接设置填写 SSH 密码。")
      client = await SSHClient.connect({
        host: profile.host.trim(),
        port: profile.port,
        authenticationMethod: SSHAuthenticationMethod.passwordBased(profile.username.trim(), secret),
        trustedHostKeys: [profile.hostKey.trim().split(/\s+/).slice(0, 2).join(" ")],
      })
    }
  } catch (error) {
    await session?.close().catch(() => {})
    throw error
  }

  let closing: Promise<void> | undefined
  function close() {
    if (!closing) {
      client.onDisconnect = null
      closing = (async () => {
        await client.close().catch(() => {})
        await session?.close().catch(() => {})
      })()
    }
    return closing
  }
  client.onDisconnect = () => { void close() }
  return {
    get connected() { return !closing },
    close,
    async run(args) {
      if (closing) throw new Error("与 Mac 的 SSH 连接已中断。")
      try {
        const response = await client.executeCommand(cliCommand(config.cliPath, args, config.pythonPath), {
          encoding: "utf8", maxResponseSize: 256 * 1024, includeStderr: true,
        })
        return commandOutput(response)
      } catch (error) {
        if (!(error instanceof TeleportCommandError)) await close()
        throw error
      }
    },
  }
}

export async function withTeleport<T>(
  config: Config,
  action: (run: Run) => Promise<T>,
  options?: { password?: string; listing?: boolean },
): Promise<T> {
  const connection = await openTeleport(config, options)
  try {
    return await action(connection.run)
  } finally {
    await connection.close()
  }
}

export async function physicalDevices(run: Run): Promise<Device[]> {
  const reported: Device[] = JSON.parse(await run(["devices", "--json"]))
  const devices = new Map<string, Device>()
  for (const device of reported) {
    if (device.type !== "physical") continue
    if (!devices.has(device.id) || device.transport === "USB") devices.set(device.id, device)
  }
  return [...devices.values()]
}

export async function targetDevice(run: Run, config: Config, self?: SelfPhone): Promise<Device> {
  if (!config.remoteHost) {
    const devices = await physicalDevices(run)
    if (config.deviceId) {
      const selected = devices.find(device => device.id === config.deviceId)
      if (selected) return selected
    } else if (self) {
      const known = devices.find(device => device.id === self.savedID)
      if (known) return known
      const sameModel = devices.filter(device => self.model && device.hardware_model === self.model)
      const osVersion = self.version.replace(/(?:\.0)+$/, "")
      const sameVersion = sameModel.filter(device => device.os_version?.split(" ").pop()?.replace(/(?:\.0)+$/, "") === osVersion)
      if (sameModel.length === 1 && sameVersion.length === 1) return sameVersion[0]
    } else if (devices.length === 1) {
      return devices[0]
    }
    if (!self?.tailnetIP) {
      throw new Error(config.deviceId
        ? "Mac 当前找不到所选 iPhone。请检查连接或清除高级设置中的手动目标。"
        : "Mac 没有唯一匹配到本机。请确认 iPhone 已与 Mac 配对并接入同网，或开启系统 Tailscale。多台同型号设备可在高级设置指定。")
    }
  }

  const host = config.remoteHost || self?.tailnetIP
  if (!host) throw new Error("没有取得本机的 Tailnet 地址。")
  const endpoint = { host, port: config.remotePort }
  let selected = config.deviceId ? { id: config.deviceId, name: config.deviceName } : undefined
  if (!selected) {
    const pairings: Pick<Device, "id" | "name" | "hardware_model">[] = JSON.parse(await run(["pairings", "--json"]))
    const byModel = pairings.filter(item => self?.model && item.hardware_model === self.model)
    selected = pairings.find(item => self?.savedID && item.id === self.savedID) ??
      (byModel.length === 1 ? byModel[0] : undefined) ??
      (pairings.length === 1 && (!pairings[0].hardware_model || !self?.model) ? pairings[0] : undefined)
  }
  if (!selected) throw new Error("Mac 上无法唯一匹配 RemotePairing 配对记录。请先为本机配对；多条记录时可在高级设置指定标识。")
  return { id: selected.id, name: selected.name || "本机 iPhone", type: "physical", transport: "RemotePairing", endpoint }
}

export function deviceArgs(config: Config, device: Device): string[] {
  const args = ["--device", device.id]
  const endpoint = device.endpoint ?? (config.remoteHost ? { host: config.remoteHost, port: config.remotePort } : undefined)
  if (endpoint) {
    args.push("--remote-pairing-host", endpoint.host, "--remote-pairing-port", String(endpoint.port))
  }
  return args
}

export function setArgs(config: Config, device: Device, point: Point): string[] {
  if (!isCoordinate(point)) throw new Error("经纬度超出有效范围。")
  const args = ["set", ...deviceArgs(config, device)]
  if (point.name) args.push("--name=" + point.name.replace(/[\r\n\x00]/g, " "))
  const coordinate = point.gps ?? point
  if (point.gps) {
    if (!isCoordinate(coordinate)) throw new Error("WGS‑84 坐标超出有效范围。")
    args.push("--wgs84")
  }
  return [...args, "--", coordinate.latitude.toFixed(7), coordinate.longitude.toFixed(7)]
}

export async function readSessions(run: Run): Promise<Session[]> {
  const sessions: Session[] = JSON.parse(await run(["status", "--json"]))
  return sessions.filter(item => item.status === "simulating" && typeof item.udid === "string" && isCoordinate(item))
}

export function sameDeviceID(left: string | undefined, right: string): boolean {
  const key = left?.toLowerCase().replace(/-/g, "")
  return !!key && key === right.toLowerCase().replace(/-/g, "")
}

export function findSession(sessions: Session[], id: string | undefined): Session | undefined {
  return sessions.find(item => sameDeviceID(id, item.udid))
}

export async function readStatus(run: Run, device: Device): Promise<Session | undefined> {
  return findSession(await readSessions(run), device.id)
}

export async function favorites(run: Run): Promise<Point[]> {
  const points: Point[] = JSON.parse(await run(["locations", "--json"]))
  return points.filter(isCoordinate)
}
