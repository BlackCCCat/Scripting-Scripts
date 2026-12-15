import { Button, List, Section, Text, VStack } from "scripting"
import { utf8 } from "../../core/bytes"
import {
  deletePairing, exportPairingAsBinary, exportPairingAsJson, exportPairingAsXml,
  loadPairing, parsePairingFile, savePairing,
} from "../../core/pairing"
import { tx } from "../../core/i18n"
import { update } from "../../kit/python"
import { pairingResult, resetPairingResult } from "../../kit/pairingStatus"
import { PairingLog, PairingResult } from "../PairingFeedback"
import { PairingActions } from "../PairingActions"
import { Working, run, useSession } from "../TunnelState"

export function PairingPage({ onChanged }: { onChanged: () => void }) {
  const { busy, active, failed, note } = useSession()
  const record = loadPairing()
  const locked = busy || !!active
  function importRecord(bytes: Uint8Array) {
    savePairing(parsePairingFile(bytes))
    resetPairingResult()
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
    <PairingResult />
    <Section header={<Text>{tx("当前记录", "Current Record")}</Text>} footer={<Text>{tx("记录保存在本脚本的钥匙串，下次连接自动使用。", "The record is saved in this script’s Keychain and reused on the next connection.")}</Text>}>
      {record ? <VStack alignment="leading" spacing={4}><Text>{record.deviceName || tx("已配对的设备", "Paired Device")}</Text>
        <Text font="caption" fontDesign="monospaced" foregroundStyle="secondaryLabel">{record.identifier}</Text></VStack>
        : <Text foregroundStyle="secondaryLabel">{tx("还没有配对", "Not paired")}</Text>}
    </Section>
    <PairingActions busy={busy} connected={!!active} onSaved={onChanged} />
    <PairingLog />
    <Section header={<Text>{tx("导入配对文件", "Import Pairing File")}</Text>} footer={<Text>{tx("支持 XML、二进制 plist 和 JSON。", "Supports XML, binary plist and JSON.")}</Text>}>
      <Button systemImage="doc" title={tx("从文件导入", "Import from File")} disabled={locked} action={() => run(async () => {
        const [path] = await DocumentPicker.pickFiles({types: ["public.data", "public.item"]})
        if (path) importRecord(await FileManager.readAsBytes(path))
      })} />
      <Button systemImage="doc.on.clipboard" title={tx("从剪贴板粘贴", "Paste from Clipboard")} disabled={locked} action={() => run(async () => {
        const text = await Pasteboard.getString()
        if (!text) throw new Error(tx("剪贴板为空", "Clipboard is empty"))
        importRecord(utf8(text))
      })} />
    </Section>
    {record ? <Section header={<Text>{tx("导出配对记录", "Export Pairing Record")}</Text>} footer={<Text>{tx("导出的文件含有配对私钥，请妥善保存。", "The exported record includes the pairing private key. Store it securely.")}</Text>}>
      {["xml", "binary", "json"].map((id, i) => <Button key={id} systemImage="square.and.arrow.up" disabled={busy}
        title={["XML plist", tx("二进制 plist", "Binary plist"), "JSON"][i]} action={() => run(() => exportRecord(id))} />)}
    </Section> : null}
    {record ? <Section><Button role="destructive" disabled={locked} systemImage="trash" title={tx("移除配对记录", "Remove Pairing Record")} action={() => run(async () => {
      if (await Dialog.confirm({ title: tx("移除配对记录？", "Remove this pairing record?"), message: tx("下次连接需要重新配对或导入记录。", "Pair again or import a record before the next connection."),
        confirmLabel: tx("移除", "Remove") })) { deletePairing(); resetPairingResult(); onChanged(); update("已移除配对记录", "Pairing record removed") }
    })} /></Section> : null}
    {pairingResult()?.phase !== "working" && (busy || note) ? <Section>{busy ? <Working note={note} /> : <Text foregroundStyle={failed ? "systemRed" : "secondaryLabel"}>{note}</Text>}</Section> : null}
  </List>
}
