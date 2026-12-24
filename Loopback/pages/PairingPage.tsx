import { Text, useState } from "scripting";
import { utf8 } from "../core/bytes";
import { tx } from "../core/i18n";
import {
  PAIRING_EXPORT_FORMATS,
  deletePairing,
  exportPairingAsBinary,
  exportPairingAsJson,
  exportPairingAsXml,
  loadPairing,
  maxPairingBytes,
  type PairingExportFormat,
} from "../core/pairing";
import { PairingValidationError } from "../kit/lockdownValidation";
import { deviceHub } from "../kit/hub";
import {
  PairingSaveError,
  inspectPairing,
  lockdownSummary,
  removeLockdown,
  type ImportChoice,
  type PairingMode,
} from "../kit/pairingFiles";
import { lockdownPreview } from "../kit/settings";
import { resetPairingResult } from "../kit/pairingStatus";
import { Panel } from "./Glass";
import { PairingView } from "./PairingView";
import { useSession } from "./TunnelState";

const modeTitle = (mode: PairingMode) => (mode === "rp" ? "RP Pairing" : "Lockdownd");

export function PairingPage({ onChanged, onClose }: { onChanged: () => void; onClose?: () => void }) {
  const { busy, active } = useSession();
  const directConnected = active?.backend === "python" && active.engine === "lockdown";
  const autoDirect = !onClose && !active && !lockdownPreview() && deviceHub.currentRoute().kind !== "rp";
  // Cold-start pairing requests and an existing RP tunnel always concern RP.
  const preview = !onClose && (directConnected || (!active && (lockdownPreview() || autoDirect)));
  const [mode, setMode] = useState<PairingMode>(preview ? "lockdown" : "rp");
  const [status, setStatus] = useState<{ message: string; error: boolean } | null>(null);
  const [pending, setPending] = useState(false);
  const record = loadPairing();
  const bridged = deviceHub.backend !== "native";
  const blocked = busy || pending;

  function select(next: PairingMode) {
    setMode(next);
    setStatus(null);
  }

  function report(message: string, error = false) {
    setStatus({ message, error });
  }

  async function perform(job: () => Promise<void>) {
    if (blocked) return;
    setPending(true);
    setStatus(null);
    try {
      await job();
    } catch {
      report(
        tx("操作失败，请检查文件和钥匙串访问权限。", "Could not complete the action. Check file and Keychain access."),
        true,
      );
    } finally {
      setPending(false);
    }
  }

  async function importBytes(bytes: Uint8Array) {
    try {
      await importRecord(bytes);
    } finally {
      bytes.fill(0);
    }
  }

  async function importRecord(bytes: Uint8Array) {
    let input;
    try {
      report(tx("正在离线验证配对文件…", "Checking the pairing file offline…"));
      input = await inspectPairing(bytes);
      setStatus(null);
    } catch (error) {
      report(
        error instanceof PairingValidationError ? error.message : tx("配对文件无效。", "Invalid pairing file."),
        true,
      );
      return;
    }
    try {
      let choice: ImportChoice = mode;
      if (input.rp && input.lockdown) {
        const result = await Dialog.actionSheet({
          title: tx("检测到复合配对文件", "Composite Pairing File"),
          message: tx(
            "仅替换所选记录。两份记录分别保存在钥匙串中。",
            "Only selected records will be replaced. Both records are stored separately in Keychain.",
          ),
          cancelButton: true,
          actions: [
            { label: tx("仅导入 RP Pairing", "Import RP Pairing Only") },
            { label: tx("仅导入 Lockdownd", "Import Lockdownd Only") },
            { label: tx("同时导入两份记录", "Import Both Records") },
          ],
        });
        if (result === null || ![0, 1, 2].includes(result)) return;
        choice = (["rp", "lockdown", "both"] as const)[result];
      } else if (!input[mode]) {
        report(
          input.rp
            ? tx("这是 RP 记录，请切换到 RP Pairing。", "Switch to RP Pairing to import this record.")
            : tx("这是 Lockdownd 记录，请切换到 Lockdownd。", "Switch to Lockdownd to import this record."),
          true,
        );
        return;
      }

      const updateRP = choice !== "lockdown";
      const updateLockdown = choice !== "rp";
      const willDisconnect = (updateRP && active && !directConnected) || (updateLockdown && directConnected);
      const previous = (updateRP && record) || (updateLockdown && lockdownSummary());
      if (
        previous &&
        !(await Dialog.confirm({
          title:
            choice === "both"
              ? tx("更新两份配对记录？", "Update Both Pairing Records?")
              : tx("替换 ", "Replace ") + modeTitle(choice) + tx(" 记录？", " Record?"),
          message:
            willDisconnect
              ? tx("更新此记录将断开当前连接。", "Replacing this record will disconnect the current tunnel.")
              : tx("所选记录会被覆盖，未选择的记录保持不变。", "Only the selected records will be overwritten."),
          confirmLabel: tx("更新", "Update"),
        }))
      )
        return;
      if (updateRP && (deviceHub.busy || (deviceHub.current && !directConnected && (bridged || deviceHub.current !== active)))) {
        report(tx("请先断开当前连接，再更新 RP 记录。", "Disconnect before updating the RP record."), true);
        return;
      }
      if (updateLockdown && directConnected && deviceHub.busy) {
        report(tx("请等待当前操作完成后再更新 Lockdownd 记录。", "Wait for the current operation to finish before updating the Lockdownd record."), true);
        return;
      }
      try {
        input.save(choice);
      } catch (error) {
        report(
          error instanceof PairingSaveError
            ? error.message
            : tx("保存失败，请检查钥匙串访问权限。", "Could not save the records. Check Keychain access."),
          true,
        );
        return;
      }
      if (choice !== "both") select(choice);
      if (updateRP) resetPairingResult();
      if (willDisconnect && deviceHub.current) await deviceHub.disconnect();
      if (updateRP || preview || directConnected) onChanged();
      report(
        choice === "both"
          ? tx("离线验证通过，已导入 RP 和 Lockdownd 两份记录。", "Offline checks passed. Both records imported.")
          : tx("离线验证通过，已导入 ", "Offline checks passed. Imported ") +
              modeTitle(choice) +
              tx(" 记录。", " record."),
      );
    } finally {
      input.dispose();
    }
  }

  async function importFile() {
    const files = await DocumentPicker.pickFiles({ types: ["public.data", "public.item"] });
    if (!files?.length) return;
    const path = files[0];
    if (typeof FileManager.stat === "function" && (await FileManager.stat(path)).size > maxPairingBytes) {
      report(tx("请选择不超过 2 MB 的配对文件。", "Choose a pairing file up to 2 MB."), true);
      return;
    }
    await importBytes(await FileManager.readAsBytes(path));
  }

  async function remove() {
    if (
      !(await Dialog.confirm({
        title: tx("移除 ", "Remove ") + modeTitle(mode) + tx(" 记录？", " Record?"),
        message:
          mode === "lockdown"
            ? tx("RP 配对和现有连接不受影响。", "RP pairing and existing connections are unaffected.")
            : tx(
                "下次连接需要重新配对或导入 RP 记录。",
                "Pair again or import an RP record before the next connection.",
              ),
        confirmLabel: tx("移除", "Remove"),
      }))
    )
      return;
    if (mode === "lockdown") {
      if (deviceHub.busy || directConnected) {
        report(tx("请先断开连接。", "Disconnect first."), true);
        return;
      }
      removeLockdown();
      onChanged();
    } else {
      if (deviceHub.busy || (deviceHub.current && !directConnected)) {
        report(tx("请先断开连接。", "Disconnect first."), true);
        return;
      }
      deletePairing();
      resetPairingResult();
      onChanged();
    }
    report(tx("已移除配对记录。", "Pairing record removed."));
  }

  async function exportRecord(id: PairingExportFormat) {
    const format = PAIRING_EXPORT_FORMATS.find((item) => item.id === id);
    if (!record || !format || mode !== "rp") return;
    if (format.text) {
      const text = id === "json" ? exportPairingAsJson(record) : exportPairingAsXml(record);
      report(
        (await ShareSheet.present([text]))
          ? tx("已导出 ", "Exported ") + format.label
          : tx("已取消导出", "Export cancelled"),
      );
      return;
    }
    const data = Data.fromUint8Array(exportPairingAsBinary(record));
    if (!data) throw new Error();
    const name = (bridged ? "pairing" : record.deviceName || "pairing") + "." + format.extension;
    const saved = await DocumentPicker.exportFiles({ files: [{ data, name }] });
    report(saved.length ? tx("已导出 ", "Exported ") + name : tx("已取消导出", "Export cancelled"));
  }

  return (
    <PairingView
      preview={preview}
      mode={mode}
      onSelect={select}
      importDisabled={blocked || (mode === "rp" && bridged && !!active)}
      busy={blocked}
      connected={!!active && !directConnected}
      lockdownConnected={directConnected}
      record={record}
      onClose={onClose}
      onSaved={() => {
        setStatus(null);
        onChanged();
      }}
      onRemove={() => void perform(remove)}
      onExport={(format) => void perform(() => exportRecord(format))}
      fromFile={() => void perform(importFile)}
      fromClipboard={() =>
        void perform(async () => {
          const text = await Pasteboard.getString();
          if (!text) return report(tx("剪贴板为空", "Clipboard is empty"), true);
          await importBytes(utf8(text));
        })
      }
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
