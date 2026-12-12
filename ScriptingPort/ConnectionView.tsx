import {
  Button, DisclosureGroup, Form, HStack, Navigation, NavigationStack, Picker,
  Section, SecureField, Text, TextField, Toggle, useRef, useState,
} from "scripting"
import { errorMessage } from "./errors"
import { confirmSSHHost, discoverMacs } from "./lan"
import { GlassLoading } from "./glass"
import { type Config, type DirectSSH, configError, modes, physicalDevices, saveConfig, withTeleport } from "./teleport"

export function ConnectionView({ initial }: { initial: Config }) {
  const dismiss = Navigation.useDismiss()
  const [config, setConfig] = useState(() => ({ ...initial, lan: { ...initial.lan }, tailnet: { ...initial.tailnet } }))
  const [password, setPassword] = useState("")
  const [remote, setRemote] = useState(!!initial.remoteHost)
  const [busy, setBusy] = useState("")
  const running = useRef(false)
  const [error, setError] = useState("")
  const direct = config.mode === "app" ? null : config[config.mode]

  function update<K extends keyof Config>(key: K, value: Config[K]) {
    setConfig(current => ({ ...current, [key]: value }))
  }

  function updateSSH<K extends keyof DirectSSH>(key: K, value: DirectSSH[K]) {
    const endpointChanged = (key === "host" || key === "port") && direct?.[key] !== value
    if (endpointChanged) setPassword("")
    setConfig(current => current.mode === "app" ? current : ({
      ...current, [current.mode]: {
        ...current[current.mode],
        ...(endpointChanged ? { hostKey: "", name: undefined } : {}),
        [key]: value,
      },
    }))
  }

  async function perform(label: string, action: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(label)
    setError("")
    try {
      await action()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      running.current = false
      setBusy("")
    }
  }

  async function scanMacs() {
    const macs = await discoverMacs()
    if (!macs.length) throw new Error("附近没有发现可用的 Mac。请检查本地网络权限、Mac 的 ScriptingPort 广播，或展开高级 SSH 设置手动连接。")
    const choice = await Dialog.actionSheet({
      title: "选择局域网中的 Mac",
      actions: macs.map(mac => ({ label: `${mac.name} · ${mac.host}` })),
    })
    if (choice === null) return
    const mac = macs[choice]
    const sameMac = config.lan.host.trim().toLowerCase() === mac.host.toLowerCase() && config.lan.port === mac.port
    if (!sameMac) setPassword("")
    setConfig(current => ({
      ...current,
      lan: { ...current.lan, ...mac, hostKey: sameMac ? current.lan.hostKey : "" },
    }))
  }

  async function chooseService() {
    if (typeof Tailscale === "undefined") throw new Error(`当前版本不支持 ${modes.app}。`)
    const connection = await Tailscale.selectConnection()
    if (!connection) return
    const session = await Tailscale.open({ connectionId: connection.id })
    try {
      const services = (await session.getServices()).filter(service =>
        service.kind === "sshPassword" || service.kind === "sshEd25519" || service.kind === "sshRSA")
      if (!services.length) throw new Error("请在 Scripting 的「应用内 Tailscale → 服务认证」添加 Mac 的 SSH 服务。")
      const index = await Dialog.actionSheet({
        title: "选择 Mac 的 SSH 服务",
        actions: services.map(service => ({ label: `${service.name} · ${service.host}:${service.port}` })),
      })
      if (index === null) return
      const service = services[index]
      setConfig(current => ({ ...current, connectionId: connection.id, serviceId: service.id, serviceName: service.name }))
    } finally {
      await session.close().catch(() => {})
    }
  }

  async function chooseDevice() {
    const prepared = await prepareConnection({ ...config, remoteHost: "" })
    if (!prepared) return
    const devices = await withTeleport(prepared, physicalDevices, { password, listing: true })
    if (!devices.length) throw new Error("Mac 当前找不到通过 USB 或局域网连接的真机。")
    const index = await Dialog.actionSheet({
      title: "选择目标 iPhone",
      actions: [{ label: "自动选择单台真机" }, ...devices.map(device => ({ label: `${device.name} · ${device.transport} · ${device.id.slice(-6)}` }))],
    })
    if (index === null) return
    const device = index ? devices[index - 1] : undefined
    setConfig(current => ({ ...current, deviceId: device?.id ?? "", deviceName: device?.name ?? "" }))
  }

  async function prepareConnection(next: Config): Promise<Config | undefined> {
    const reason = configError(next, false)
    if (reason) throw new Error(reason)
    if (next.mode === "app") return next

    const mode = next.mode
    const profile = next[mode]
    if (profile.hostKey.trim()) return next

    const key = await confirmSSHHost(profile.host.trim(), profile.port)
    if (!key) return
    const trusted = { ...profile, hostKey: key }
    setConfig(current => ({ ...current, [mode]: trusted }))
    return { ...next, [mode]: trusted }
  }

  async function save() {
    const next = {
      ...config,
      cliPath: config.cliPath.trim(),
      pythonPath: config.pythonPath.trim(),
      remoteHost: remote ? config.remoteHost.trim() : "",
      deviceId: config.deviceId.trim(),
    }
    if (remote && !next.remoteHost) throw new Error("请输入目标 iPhone 的 RemotePairing 地址。")
    const prepared = await prepareConnection(next)
    if (!prepared) return
    saveConfig(prepared, password)
    dismiss(prepared)
  }

  return (
    <NavigationStack>
      <Form
        navigationTitle="连接设置"
        navigationBarTitleDisplayMode="inline"
        disabled={!!busy}
        interactiveDismissDisabled={!!busy}
        overlay={busy ? <GlassLoading title={busy} /> : undefined}
        toolbar={{
          cancellationAction: <Button title="取消" disabled={!!busy} action={() => dismiss()} />,
          confirmationAction: <Button title="保存" disabled={!!busy} action={() => void perform("正在保存连接", save)} />,
        }}
      >
        <Section header={<Text>连接 Mac</Text>} footer={<Text>
          {config.mode === "tailnet" ? "使用 iPhone 系统 Tailscale 的路由访问 Mac。" :
            config.mode === "app" ? "使用 Scripting 内已登录的 Tailscale 和保存的 SSH 服务。" :
              "使用 Mac 在当前局域网中的地址。"}
        </Text>}>
          <Picker
            title="连接方式"
            value={config.mode}
            onChanged={(value: string) => {
              if (value !== "lan" && value !== "app" && value !== "tailnet") return
              update("mode", value)
              setPassword("")
              setError("")
            }}
            disabled={!!busy}
          >
            {Object.entries(modes).map(([id, label]) => <Text key={id} tag={id}>{label}</Text>)}
          </Picker>
          {config.mode === "lan" ? <Button title={config.lan.name ? "重新扫描局域网" : "扫描局域网"}
            systemImage="wifi" disabled={!!busy} action={() => void perform("正在扫描局域网", scanMacs)} /> : null}
          {direct ? <>
            {config.mode === "lan" && direct.host ? <Text font="subheadline">{direct.name || direct.host}</Text> : null}
            {config.mode === "tailnet" ? <Input label="Mac 地址" value={direct.host}
              onChanged={value => updateSSH("host", value)} prompt="Tailnet IP 或 MagicDNS" /> : null}
            {direct.host || config.mode === "tailnet" ? <>
              <Input label="用户名" value={direct.username} onChanged={value => updateSSH("username", value)} />
              <HStack spacing={12}>
                <Text>密码</Text>
                <SecureField title="" accessibilityLabel="SSH 密码" value={password} onChanged={setPassword}
                  prompt="留空沿用钥匙串密码" />
              </HStack>
            </> : null}
            <DisclosureGroup title="高级 SSH 设置" disabled={!!busy}>
              {config.mode === "lan" ? <Input label="Mac 地址" value={direct.host}
                onChanged={value => updateSSH("host", value)} prompt="手动填写局域网地址" /> : null}
              <Input label="SSH 端口" value={direct.port ? String(direct.port) : ""} onChanged={value => updateSSH("port", Number(value))} number />
              <Input label="主机公钥" value={direct.hostKey} onChanged={value => updateSSH("hostKey", value)}
                prompt="可选，首次保存时可核对指纹" />
            </DisclosureGroup>
          </> : <Button title={config.serviceName || "选择已保存的 SSH 服务"} systemImage="server.rack"
            disabled={!!busy} action={() => void perform("正在读取 SSH 服务", chooseService)} />}
        </Section>
        <Section header={<Text>目标 iPhone</Text>}>
          <Text>{remote ? "手动 RemotePairing 地址" : config.deviceId ? config.deviceName || "手动指定设备" : "自动识别本机"}</Text>
          <DisclosureGroup title="高级设备设置">
            <Toggle title="指定 RemotePairing 地址" value={remote} onChanged={value => {
              setRemote(value)
              setConfig(current => ({ ...current, deviceId: "", deviceName: "" }))
            }} />
            {remote ? <Input label="iPhone 地址" value={config.remoteHost}
              onChanged={value => update("remoteHost", value)} prompt="手机 Tailnet IP" /> : null}
            <Input label="配对端口" value={config.remotePort ? String(config.remotePort) : ""}
              onChanged={value => update("remotePort", Number(value))} number />
            {remote ? <Input label="配对标识" value={config.deviceId} onChanged={value => update("deviceId", value)}
              prompt="可选，由 Mac 的记录匹配" /> : <Button title="手动选择设备" systemImage="iphone"
              action={() => void perform("Mac 正在查找 iPhone", chooseDevice)} />}
            {config.deviceId || remote ? <Button title="恢复自动识别" systemImage="arrow.counterclockwise"
              action={() => {
                setRemote(false)
                setConfig(current => ({ ...current, deviceId: "", deviceName: "", remoteHost: "", remotePort: 49152 }))
              }} /> : null}
          </DisclosureGroup>
        </Section>
        <Section>
          <DisclosureGroup title="Teleport CLI 高级设置" disabled={!!busy}>
            <Input label="路径" value={config.cliPath} onChanged={value => update("cliPath", value)} />
            <Input label="Python" value={config.pythonPath} onChanged={value => update("pythonPath", value)}
              prompt="选填，使用指定的 Python 环境" />
          </DisclosureGroup>
        </Section>
        {error ? <Section><Text foregroundStyle="systemRed" font="footnote">{error}</Text></Section> : null}
      </Form>
    </NavigationStack>
  )
}

function Input({ label, value, onChanged, prompt, number }: {
  label: string
  value: string
  onChanged: (value: string) => void
  prompt?: string
  number?: boolean
}) {
  return (
    <HStack spacing={12}>
      <Text>{label}</Text>
      <TextField title="" accessibilityLabel={label} value={value} prompt={prompt} onChanged={onChanged}
        textInputAutocapitalization="never" autocorrectionDisabled keyboardType={number ? "numberPad" : "default"} />
    </HStack>
  )
}
