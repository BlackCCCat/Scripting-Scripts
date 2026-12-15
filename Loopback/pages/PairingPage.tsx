// Pairing UI. Credentials are stored only in this script's Keychain.

import { Button, HStack, Image, List, Section, Spacer, Text, VStack, useState } from "scripting";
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
import { PairingLog, PairingResult } from "./PairingFeedback";
import { PairingActions } from "./PairingActions";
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
        report((await ShareSheet.present([text])) ? `✓ 已导出 ${format.label}` : "已取消导出");
        return;
      }
      const data = Data.fromUint8Array(exportPairingAsBinary(record));
      if (!data) throw new Error("无法构造导出数据");
      const name = `${record.deviceName || "pairing"}.${format.extension}`;
      const saved = await DocumentPicker.exportFiles({ files: [{ data, name }] });
      report(saved.length > 0 ? `✓ 已导出 ${name}` : "已取消导出");
    } catch (error) {
      report(`导出失败：${describeError(error)}`, true);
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
      report(`✓ 已导入：${imported.deviceName || imported.identifier}`);
    } catch (error) {
      report(`解析失败：${describeError(error)}`, true);
    }
  }

  async function importFromFile() {
    try {
      const files = await DocumentPicker.pickFiles({ types: ["public.data", "public.item"] });
      if (!files || files.length === 0) return;
      // 二进制 plist 也要能读，按字节读而不是按字符串
      importBytes(FileManager.readAsBytesSync(files[0]));
    } catch (error) {
      report(`读取文件失败：${describeError(error)}`, true);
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
    <List navigationTitle={tx("配对", "Pair Device")} navigationBarTitleDisplayMode="inline" listStyle="insetGroup"
      toolbar={onClose ? { cancellationAction: <Button title={tx("关闭", "Close")} action={onClose} /> } : undefined}>
      <PairingResult />
      <Section header={<Text>{tx("当前记录", "Current Record")}</Text>}>
        {record ? (
          <VStack alignment="leading" spacing={4}>
            <Text>{record.deviceName || tx("已配对的设备", "Paired Device")}</Text>
            <Text font="caption" foregroundStyle="secondaryLabel" fontDesign="monospaced">
              {record.identifier}
            </Text>
          </VStack>
        ) : (
          <Text foregroundStyle="secondaryLabel">{tx("还没有配对", "Not paired")}</Text>
        )}
      </Section>

      <PairingActions busy={busy} connected={!!active} onSaved={() => {
        setStatus(null);
        setRecord(loadPairing());
        onChanged();
      }} />
      <PairingLog />

      <Section
        header={<Text>{tx("导入配对文件", "Import Pairing File")}</Text>}
        footer={
          <Text foregroundStyle="tertiaryLabel">
            {tx("导入已有记录后，所有连接方式共用本脚本钥匙串中的记录。支持 XML、二进制 plist 和 JSON。", "All methods share this script’s Keychain. Import XML, binary plist or JSON.")}
          </Text>
        }
      >
        <Button disabled={busy} title={tx("从文件导入", "Import from File")} systemImage="doc" action={() => void importFromFile()} />
        <Button disabled={busy} title={tx("从剪贴板粘贴", "Paste from Clipboard")} systemImage="doc.on.clipboard" action={() => void importFromClipboard()} />
      </Section>

      {record ? (
        <Section
          header={<Text>{tx("导出配对记录", "Export Pairing Record")}</Text>}
          footer={
            <Text foregroundStyle="tertiaryLabel">
              {tx("导出的文件含有配对私钥，请妥善保存。", "The exported file contains the private key. Store it securely.")}
            </Text>
          }
        >
          {PAIRING_EXPORT_FORMATS.map((format) => (
            <Button key={format.id} action={() => void exportRecord(format.id)}>
              <HStack spacing={10}>
                <Image systemName="square.and.arrow.up" foregroundStyle="systemBlue" frame={{ width: 26 }} />
                <VStack alignment="leading" spacing={2}>
                  <Text foregroundStyle="label">{format.label}</Text>
                  <Text font="caption" foregroundStyle="tertiaryLabel" lineLimit={2}>
                    {format.detail}
                  </Text>
                </VStack>
                <Spacer />
              </HStack>
            </Button>
          ))}
        </Section>
      ) : null}

      {status ? (
        <Section>
          <Text foregroundStyle={status.error ? "systemRed" : "secondaryLabel"}>{status.message}</Text>
        </Section>
      ) : null}
    </List>
  );
}
