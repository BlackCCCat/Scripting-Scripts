import { Button, DisclosureGroup, Form, Navigation, NavigationStack, Section, SecureField, Text, TextField, Toggle, useState } from "scripting"
import { getSavedSftpPassword, parseSftpHostKey, saveSftpMount, type SftpConnection, type SftpMount, type SftpTarget } from "../manager/SftpMounts"
import { SftpDirectoryView } from "./SftpDirectoryView"

function hostValue(input: string): string {
  const host = input.trim().replace(/^\[(.*)\]$/, "$1")
  return /^[\w.:%-]+$/.test(host) && !host.startsWith("-") &&
    (!host.includes(":") || host.indexOf(":") !== host.lastIndexOf(":")) ? host : ""
}

export function SftpMountPage({ mount, onSaved }: { mount?: SftpMount; onSaved: () => void }) {
  const dismiss = Navigation.useDismiss()
  const [savedPassword] = useState(() => mount ? getSavedSftpPassword(mount.id) : null)
  const [name, setName] = useState(mount?.name ?? "")
  const [host, setHost] = useState(mount?.host ?? "")
  const [port, setPort] = useState(String(mount?.port ?? 22))
  const [username, setUsername] = useState(mount?.username ?? "")
  const [password, setPassword] = useState("")
  const [hostKey, setHostKey] = useState(mount?.hostKey ?? "")
  const [tailscaleHost, setTailscaleHost] = useState(mount?.tailscaleHost ?? "")
  const [remember, setRemember] = useState(savedPassword !== null)
  const [selection, setSelection] = useState<{
    target: SftpTarget
    password: string
    initialDirectory?: string
    tailscaleConnectionId?: string
  } | null>(null)

  const directHost = hostValue(host)
  const alternateHost = hostValue(tailscaleHost)
  const portNumber = Number(port.trim())
  const validPort = /^\d+$/.test(port.trim()) && portNumber >= 1 && portNumber <= 65535
  const account = username.trim()
  const sameServer = !!mount && directHost.toLowerCase() === mount.host.toLowerCase() && portNumber === mount.port &&
    alternateHost.toLowerCase() === (mount.tailscaleHost ?? "").toLowerCase()
  const sameLogin = sameServer && account === mount?.username
  const publicKey = !sameServer && hostKey === mount?.hostKey ? "" : hostKey.trim()
  const connectionPassword = password || (sameLogin ? savedPassword ?? "" : "")
  const canSaveDirectly = !!mount && sameLogin && validPort && (!tailscaleHost.trim() || !!alternateHost) &&
    publicKey === (mount.hostKey ?? "") && !password && (!remember || savedPassword !== null)

  const testConnection = async () => {
    const pinnedKey = parseSftpHostKey(publicKey)
    let message = ""
    if (!directHost || (tailscaleHost.trim() && !alternateHost)) {
      message = "请填写 IP 或主机名，端口请单独填写。"
    } else if (!validPort) {
      message = "端口必须是 1 至 65535 的整数。"
    } else if (!account || !connectionPassword) {
      message = "请填写服务器用户名和密码。"
    } else if (publicKey && !pinnedKey) {
      message = "SSH 主机公钥格式有误，请粘贴服务器 .pub 文件中的公钥。"
    }
    if (message) {
      await Dialog.alert({ title: "检查连接设置", message })
      return
    }
    setSelection({
      target: { host: directHost, port: portNumber, username: account, hostKey: pinnedKey, tailscaleHost: alternateHost || undefined },
      password: connectionPassword,
      initialDirectory: sameLogin ? mount?.root : undefined,
      tailscaleConnectionId: sameServer ? mount?.tailscaleConnectionId : undefined,
    })
  }

  const persist = async (settings: Omit<SftpMount, "name">, secret?: string | null) => {
    try {
      const folder = settings.root.split("/").filter(Boolean).at(-1)
      saveSftpMount({
        ...settings,
        name: name.trim() || (folder ? `${settings.host} / ${folder}` : settings.host),
      }, secret, !!mount)
      dismiss()
      onSaved()
    } catch (error) {
      await Dialog.alert({ title: mount ? "保存失败" : "挂载失败", message: error instanceof Error ? error.message : String(error) })
    }
  }

  const mountDirectory = (root: string, identity: Pick<SftpConnection, "hostKey" | "tailscaleConnectionId">) => {
    if (!selection) return
    return persist({
      ...selection.target,
      ...identity,
      id: mount?.id ?? UUID.string(),
      root,
      connectionRevision: mount ? UUID.string() : undefined,
    }, remember ? selection.password : mount ? null : undefined)
  }

  return (
    <NavigationStack>
      {selection ? (
        <SftpDirectoryView {...selection} onBack={() => setSelection(null)} onChoose={mountDirectory} chooseTitle={mount ? "保存此文件夹" : undefined} />
      ) : (
        <Form navigationTitle={mount ? "编辑 SFTP 目录" : "添加 SFTP 目录"} navigationBarTitleDisplayMode="inline" toolbar={{
          cancellationAction: <Button title="取消" action={dismiss} />,
        }}>
          <Section title="挂载名称（可选）">
            <TextField title="" accessibilityLabel="挂载名称（可选）" value={name} onChanged={setName} />
          </Section>
          <Section title="地址">
            <TextField title="" accessibilityLabel="地址" value={host} onChanged={setHost} prompt="IP 或主机名" textInputAutocapitalization="never" autocorrectionDisabled />
          </Section>
          <Section title="端口">
            <TextField title="" accessibilityLabel="端口" value={port} onChanged={setPort} keyboardType="numberPad" />
          </Section>
          <Section title="用户名">
            <TextField title="" accessibilityLabel="用户名" value={username} onChanged={setUsername} textInputAutocapitalization="never" autocorrectionDisabled />
          </Section>
          <Section title="密码">
            <SecureField title="" accessibilityLabel="密码" value={password} onChanged={setPassword} prompt={sameLogin && savedPassword ? "留空沿用已保存的密码" : undefined} />
            <Toggle title="将密码保存到钥匙串" value={remember} onChanged={setRemember} />
          </Section>
          <Section header={<Text>Tailscale 地址（可选）</Text>} footer={<Text>直连不可达时尝试应用内 Tailscale。仅在两种网络的地址不同时填写。</Text>}>
            <TextField title="" accessibilityLabel="Tailscale 地址（可选）" value={tailscaleHost} onChanged={setTailscaleHost} textInputAutocapitalization="never" autocorrectionDisabled />
          </Section>
          <Section>
            <DisclosureGroup title="高级设置">
              <Text>SSH 主机公钥（可选）</Text>
              <TextField title="" accessibilityLabel="SSH 主机公钥（可选）" value={hostKey} onChanged={setHostKey} prompt="ssh-ed25519 …" textInputAutocapitalization="never" autocorrectionDisabled />
            </DisclosureGroup>
          </Section>
          <Section>
            {canSaveDirectly && mount ? (
              <Button title="保存更改" systemImage="checkmark" action={() => persist(mount, remember ? undefined : null)} />
            ) : null}
            <Button title="测试连接" systemImage="network" action={testConnection} />
          </Section>
        </Form>
      )}
    </NavigationStack>
  )
}
