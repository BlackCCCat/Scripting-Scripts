import { isAddress, validPort } from "./teleport"

export interface MacEndpoint {
  name: string
  host: string
  port: number
}

const sshType = "_ssh._tcp"
const scriptingType = "_scripting._tcp"

export function endpointFromService(service: BonjourResolvedService): MacEndpoint | undefined {
  const type = service.type.replace(/\.$/, "")
  if (type !== sshType) {
    const tag = service.txtRecord.app
    if (type !== scriptingType || !tag || new TextDecoder().decode(tag) !== "scriptingport") return
  }
  const candidates = [
    service.hostname.replace(/\.$/, ""),
    service.addresses.find(item => item.family === "IPv4")?.address,
    service.addresses.find(item => item.family === "IPv6")?.address,
  ]
  const host = candidates.find(candidate => candidate && isAddress(candidate))
  if (host && validPort(service.port)) {
    return { name: service.name, host, port: service.port }
  }
}

export async function discoverMacs(): Promise<MacEndpoint[]> {
  if (typeof Bonjour === "undefined") throw new Error("当前 Scripting 版本不支持 Bonjour。可以手动输入 Mac 地址。")
  const types = Bonjour.supportedServiceTypes
    .map(type => type.replace(/\.$/, ""))
    .filter(type => type === sshType || type === scriptingType)
  if (!types.length) throw new Error("当前 Scripting 版本未开放 SSH 或脚本服务发现。可以手动输入 Mac 地址。")
  const services = new Map<string, BonjourService>()
  const browsers: BonjourBrowser[] = []
  const endpoints = new Map<string, MacEndpoint>()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await new Promise<void>((done, fail) => {
      timer = setTimeout(done, 2200)
      for (const type of types) {
        browsers.push(Bonjour.browse({
          type,
          onFound: service => services.set(`${type}/${service.name}/${service.domain}`, service),
          onRemoved: service => services.delete(`${type}/${service.name}/${service.domain}`),
          onError: fail,
        }))
      }
    })

    const found = [...services.values()]
    for (let i = 0; i < found.length; i += 6) {
      const resolved = await Promise.allSettled(found.slice(i, i + 6).map(service => Bonjour.resolve(service, { timeout: 1200 })))
      for (const item of resolved) {
        if (item.status !== "fulfilled") continue
        const endpoint = endpointFromService(item.value)
        if (endpoint) endpoints.set(`${endpoint.host.toLowerCase()}:${endpoint.port}`, endpoint)
      }
    }
  } finally {
    clearTimeout(timer)
    for (const browser of browsers) browser.stop()
  }

  return [...endpoints.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export async function confirmSSHHost(host: string, port: number): Promise<string | undefined> {
  if (!isAddress(host) || !validPort(port)) {
    throw new Error("Mac 的 SSH 地址或端口无效。")
  }
  const folder = `${FileManager.temporaryDirectory}/scriptingport-ssh-${UUID.string()}`
  await FileManager.createDirectory(folder)
  let key: string | undefined
  try {
    const result = await Shell.run(
      "ssh -F /dev/null -nNT -oBatchMode=yes -oPreferredAuthentications=none -oIdentityAgent=none " +
      "-oStrictHostKeyChecking=accept-new -oUserKnownHostsFile=./known_hosts -oGlobalKnownHostsFile=/dev/null " +
      `-oUpdateHostKeys=no -oHashKnownHosts=no -oConnectTimeout=5 -p ${port} -l scriptingport-host-check -- ${host}`,
      { cwd: folder, timeout: 6 },
    )
    if (!result.cancelled && await FileManager.exists(`${folder}/known_hosts`)) {
      const hosts = await FileManager.readAsString(`${folder}/known_hosts`)
      key = hosts.split(/\r?\n/).map(line => line.trim().split(/\s+/).slice(1, 3).join(" "))
        .find(line => /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)) [A-Za-z0-9+/]+={0,2}$/.test(line))
    }
  } catch {
    throw new Error("无法读取 SSH 主机指纹。请检查 Scripting 的 Shell 权限和 Mac 的远程登录，也可在高级设置填写已核对的公钥。")
  } finally {
    await FileManager.remove(folder).catch(() => {})
  }
  const data = key ? Data.fromBase64String(key.split(" ")[1]) : null
  if (!key || !data) throw new Error("无法读取 SSH 主机指纹。请检查 Mac 的远程登录和网络，或在高级设置填写已核对的公钥。")
  const fingerprint = "SHA256:" + Crypto.sha256(data).toBase64String().replace(/=+$/, "")
  const trusted = await Dialog.confirm({
    title: "核对 Mac 的 SSH 指纹",
    message: `${host}:${port}\n\n${fingerprint}\n\n请与 Mac 上的 SSH 主机指纹核对。确认后才会发送登录密码。`,
    confirmLabel: "信任此 Mac",
    cancelLabel: "取消",
  })
  return trusted ? key : undefined
}
