// Pairing UI. Credentials are stored only in this script's Keychain.

import { Text, useState } from "scripting";
import { utf8 } from "../core/bytes";
import { describeError } from "../core/debug";
import {
  PAIRING_EXPORT_FORMATS,
  exportPairingAsBinary,
  exportPairingAsJson,
  exportPairingAsXml,
  loadPairing,
  parsePairingFile,
  savePairing,
  type PairingExportFormat,
  type PairingRecord,
} from "../core/pairing";
import { resetPairingResult } from "../kit/pairingStatus";
import { PairingView } from "./PairingView";
import { Panel } from "./Glass";
import { useSession } from "./TunnelState";
import { tx } from "../core/i18n";
import { deviceHub } from "../kit/hub";

export function PairingPage({ onChanged, onClose }: { onChanged: () => void; onClose?: () => void }) {
  const [record, setRecord] = useState<PairingRecord | null>(() => loadPairing());
  const [status, setStatus] = useState<{ message: string; error: boolean } | null>(null);
  const { busy, active } = useSession();

  function report(message: string, error = false) {
    setStatus({ message, error });
  }

  /**
   * 导出。纯文本走分享面板（可以直接粘进别处），二进制存成文件。
   * 两条路导出的东西本脚本都读得回来。
   */
  async function exportRecord(id: PairingExportFormat) {
    if (!record) return;
    const format = PAIRING_EXPORT_FORMATS.find((item) => item.id === id);
    if (!format) return;
    try {
      if (format.text) {
        const text = id === "json" ? exportPairingAsJson(record) : exportPairingAsXml(record);
        report((await ShareSheet.present([text])) ? tx("已导出 ", "Exported ") + format.label : tx("已取消导出", "Export cancelled"));
        return;
      }
      const data = Data.fromUint8Array(exportPairingAsBinary(record));
      if (!data) throw new Error(tx("无法构造导出数据", "Could not generate the file"));
      const name = `${record.deviceName || "pairing"}.${format.extension}`;
      const saved = await DocumentPicker.exportFiles({ files: [{ data, name }] });
      report(saved.length > 0 ? tx("已导出 ", "Exported ") + name : tx("已取消导出", "Export cancelled"));
    } catch (error) {
      report(tx("导出失败 · ", "Export failed · ") + describeError(error), true);
    }
  }

  function importBytes(bytes: Uint8Array) {
    try {
      const imported = parsePairingFile(bytes);
      savePairing(imported);
      resetPairingResult();
      setRecord(imported);
      void deviceHub.disconnect();
      onChanged();
      report(tx("已导入 ", "Imported ") + (imported.deviceName || imported.identifier));
    } catch (error) {
      report(tx("解析失败 · ", "Invalid record · ") + describeError(error), true);
    }
  }

  async function importFromFile() {
    try {
      const files = await DocumentPicker.pickFiles({ types: ["public.data", "public.item"] });
      if (!files || files.length === 0) return;
      // 二进制 plist 也要能读，按字节读而不是按字符串
      importBytes(FileManager.readAsBytesSync(files[0]));
    } catch (error) {
      report(tx("读取文件失败 · ", "Could not read file · ") + describeError(error), true);
    }
  }

  async function importFromClipboard() {
    const text = await Pasteboard.getString();
    if (!text) {
      report(tx("剪贴板为空", "Clipboard is empty"), true);
      return;
    }
    importBytes(utf8(text));
  }

  return (
    <PairingView
      importDisabled={busy}
      busy={busy}
      connected={!!active}
      record={record}
      onClose={onClose}
      onSaved={() => {
        setStatus(null);
        setRecord(loadPairing());
        onChanged();
      }}
      onExport={exportRecord}
      fromFile={importFromFile}
      fromClipboard={importFromClipboard}
      feedback={
        status ? (
          <Panel>
            <Text foregroundStyle={status.error ? "systemRed" : "secondaryLabel"}>{status.message}</Text>
          </Panel>
        ) : undefined
      }
    />
  );
}
