import { Text, useState } from "scripting"
import { utf8 } from "../../core/bytes"
import {
  deletePairing,
  exportPairingAsBinary,
  exportPairingAsJson,
  exportPairingAsXml,
  loadPairing,
  parsePairingFile,
  savePairing,
} from "../../core/pairing"
import { tx } from "../../core/i18n"
import { update } from "../../kit/python"
import { pairingResult, resetPairingResult } from "../../kit/pairingStatus"
import { PairingView } from "../PairingView"
import { Panel } from "../Glass"
import { Working, run, useSession } from "../TunnelState"

export function PairingPage({ onChanged }: { onChanged: () => void }) {
  const { busy, active, failed, note } = useSession()
  const record = loadPairing()
  // Only file actions use the shared task message here. Pairing has a separate result.
  const [fileAction, setFileAction] = useState(false)
  function runFileAction(action: () => Promise<void>) {
    setFileAction(true)
    run(action)
  }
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
      await DocumentPicker.exportFiles({ files: [{ data, name: "pairing.mobiledevicepairing" }] })
    } else {
      await ShareSheet.present([format === "xml" ? exportPairingAsXml(current) : exportPairingAsJson(current)])
    }
  }
  return (
    <PairingView
      importDisabled={busy || !!active}
      record={record}
      busy={busy}
      connected={!!active}
      onSaved={onChanged}
      onExport={(format) => runFileAction(() => exportRecord(format))}
      fromFile={() =>
        runFileAction(async () => {
          const [path] = await DocumentPicker.pickFiles({ types: ["public.data", "public.item"] })
          if (path) importRecord(await FileManager.readAsBytes(path))
        })
      }
      fromClipboard={() =>
        runFileAction(async () => {
          const text = await Pasteboard.getString()
          if (!text) throw new Error(tx("剪贴板为空", "Clipboard is empty"))
          importRecord(utf8(text))
        })
      }
      onRemove={() =>
        runFileAction(async () => {
          if (
            await Dialog.confirm({
              title: tx("移除配对记录？", "Remove this pairing record?"),
              message: tx("下次连接需要重新配对或导入记录。", "Pair again or import a record before the next connection."),
              confirmLabel: tx("移除", "Remove"),
            })
          ) {
            deletePairing()
            resetPairingResult()
            onChanged()
            update("已移除配对记录", "Pairing record removed")
          }
        })
      }
      feedback={
        fileAction && pairingResult()?.phase !== "working" && (busy || note) ? (
          <Panel>{busy ? <Working note={note} /> : <Text foregroundStyle={failed ? "systemRed" : "secondaryLabel"}>{note}</Text>}</Panel>
        ) : undefined
      }
    />
  )
}
