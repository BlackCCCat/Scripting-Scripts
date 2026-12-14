import { Button, List, Notification, Section, Text, VStack, useState } from "scripting"
import { PAIRING_DISPLAY_NAME } from "../../core/bonjour"
import { utf8 } from "../../core/bytes"
import { createHostIdentity, createPIN, pairThisDevice } from "../../core/pair_setup"
import { exportPairingAsBinary, exportPairingAsJson, exportPairingAsXml } from "../../core/pairing"
import { tx } from "../../core/i18n"
import { update } from "../../kit/python"
import { deletePairing, loadPairing, parsePairingFile, savePairing } from "../../core/pairing"
import { deviceHub } from "../../kit/hub"
import { prepareVPN } from "../../kit/vpn"
import { loadConnectionSettings } from "../../kit/settings"
import { releaseKeepAlive, retainKeepAlive } from "../../utils/keepalive"
import { Working, run, useSession } from "../TunnelState"

export function PairingPage({ onChanged }: { onChanged: () => void }) {
  const { busy, failed, note } = useSession()
  const [pin, setPin] = useState("")
  const record = loadPairing()
  const locked = busy || deviceHub.connected
  const canPublish = typeof Bonjour !== "undefined" && Bonjour.supportedServiceTypes.some(type => type.replace(/\.$/, "") === "_remotepairing-pairable-host._tcp")
  const pinHint = tx(`打开「设置 → 隐私与安全性 → 开发者 → 配对」，选择 ${PAIRING_DISPLAY_NAME}。先输入设备密码，再输入 PIN。`,
    `In Settings → Privacy & Security → Developer → Pairing, select ${PAIRING_DISPLAY_NAME}. Enter the device passcode first, then the PIN.`)
  async function startPairing() {
    if (deviceHub.connected) throw new Error(tx("请先断开隧道再配对", "Disconnect the tunnel before pairing."))
    await prepareVPN(loadConnectionSettings(), update)
    const host = await createHostIdentity()
    const code = createPIN()
    await retainKeepAlive("pairing").catch(() => false)
    setPin(code)
    try {
      await Notification.schedule({ title: PAIRING_DISPLAY_NAME + " · " + code, body: pinHint, threadIdentifier: "cdtunnel-pin" }).catch(() => false)
      const candidate = await pairThisDevice(host, code, message => update(message, "Waiting for device pairing…"))
      await deviceHub.openWith(candidate, update)
      try { savePairing(candidate) } catch (error) { await deviceHub.disconnect(); throw error }
      onChanged()
      update("配对完成，已保存记录并连接", "Paired, saved and connected")
    } finally {
      host.privateKey.fill(0)
      setPin("")
      await releaseKeepAlive("pairing")
      await Notification.removeAllDeliveredsOfCurrentScript().catch(() => undefined)
    }
  }
  async function imported(bytes: Uint8Array) {
    savePairing(parsePairingFile(bytes))
    onChanged()
    update("配对记录已保存", "Pairing record saved")
  }
  async function exportRecord(format: string) {
    const current = loadPairing()
    if (!current) return
    if (format === "binary") {
      const data = Data.fromUint8Array(exportPairingAsBinary(current))
      if (!data) throw new Error(tx("无法生成文件", "Could not create the file"))
      await DocumentPicker.exportFiles({files: [{data, name: "pairing.mobiledevicepairing"}]})
    } else {
      await ShareSheet.present([format === "xml" ? exportPairingAsXml(current) : exportPairingAsJson(current)])
    }
  }
  return <List navigationTitle={tx("配对", "Pair Device")} listStyle="insetGroup" navigationBarTitleDisplayMode="inline">
    <Section header={<Text>{tx("当前记录", "Current Record")}</Text>} footer={<Text>{tx("记录保存在本脚本的钥匙串，下次连接自动使用。", "The record is saved in this script’s Keychain and reused on the next connection.")}</Text>}>
      {record ? <VStack alignment="leading" spacing={4}><Text>{record.deviceName || tx("已配对的设备", "Paired Device")}</Text>
        <Text font="caption" fontDesign="monospaced" foregroundStyle="secondaryLabel">{record.identifier}</Text></VStack>
        : <Text foregroundStyle="secondaryLabel">{tx("还没有配对", "Not paired")}</Text>}
    </Section>
    {pin ? <Section header={<Text>{tx("输入这个 PIN", "Enter this PIN")}</Text>} footer={<Text>{pinHint}</Text>}>
      <Text font="largeTitle" fontDesign="monospaced">{pin}</Text></Section> : null}
    <Section header={<Text>{tx("配对这台设备", "Pair This Device")}</Text>}
      footer={<Text>{canPublish ? pinHint : tx("当前 Scripting 未声明配对广播类型，可在下方导入已有记录。", "This Scripting build does not advertise the pairing host service. Import an existing record below.")}</Text>}>
      <Button systemImage="link" title={tx("开始配对", "Start Pairing")} disabled={locked || !canPublish} action={() => run(startPairing)} />
    </Section>
    <Section header={<Text>{tx("导入配对文件", "Import Pairing File")}</Text>} footer={<Text>{tx("支持 XML、二进制 plist 和 JSON。", "Supports XML, binary plist and JSON.")}</Text>}>
      <Button systemImage="doc" title={tx("从文件导入", "Import from File")} disabled={locked} action={() => run(async () => {
        const [path] = await DocumentPicker.pickFiles({types: ["public.data", "public.item"]})
        if (path) await imported(await FileManager.readAsBytes(path))
      })} />
      <Button systemImage="doc.on.clipboard" title={tx("从剪贴板粘贴", "Paste from Clipboard")} disabled={locked} action={() => run(async () => {
        const text = await Pasteboard.getString()
        if (!text) throw new Error(tx("剪贴板为空", "Clipboard is empty"))
        await imported(utf8(text))
      })} />
    </Section>
    {record ? <Section header={<Text>{tx("导出配对记录", "Export Pairing Record")}</Text>} footer={<Text>{tx("导出的文件含有配对私钥，请妥善保存。", "The exported record includes the pairing private key. Store it securely.")}</Text>}>
      {["xml", "binary", "json"].map((id, i) => <Button key={id} systemImage="square.and.arrow.up" disabled={busy}
        title={["XML plist", tx("二进制 plist", "Binary plist"), "JSON"][i]} action={() => run(() => exportRecord(id))} />)}
    </Section> : null}
    {record ? <Section><Button role="destructive" disabled={locked} systemImage="trash" title={tx("移除配对记录", "Remove Pairing Record")} action={() => run(async () => {
      if (await Dialog.confirm({ title: tx("移除配对记录？", "Remove this pairing record?"), message: tx("下次连接需要重新配对或导入记录。", "Pair again or import a record before the next connection."),
        confirmLabel: tx("移除", "Remove") })) { deletePairing(); onChanged(); update("已移除配对记录", "Pairing record removed") }
    })} /></Section> : null}
    {busy || note ? <Section>{busy ? <Working note={note} /> : <Text foregroundStyle={failed ? "systemRed" : "secondaryLabel"}>{note}</Text>}</Section> : null}
  </List>
}
