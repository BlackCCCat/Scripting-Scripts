import {
  Button,
  HStack,
  Image,
  Navigation,
  NavigationStack,
  Picker,
  Spacer,
  Text,
  VStack,
  type VirtualNode,
} from "scripting";
import { tx } from "../core/i18n";
import { PAIRING_EXPORT_FORMATS, type PairingExportFormat, type PairingRecord } from "../core/pairing";
import { Action, accent, detail, Line, Page, Panel, success, secondaryButton } from "./Glass";
import { lockdownSummary, type PairingMode } from "../kit/pairingFiles";
import { PairingActions } from "./PairingActions";
import { PairingLog, PairingResult } from "./PairingFeedback";

type Props = {
  directMode: boolean;
  mode: PairingMode;
  onSelect: (mode: PairingMode) => void;
  busy: boolean;
  connected: boolean;
  lockdownConnected?: boolean;
  importDisabled: boolean;
  record: PairingRecord | null;
  onSaved: () => void;
  onClose?: () => void;
  onRemove: () => void;
  onExport: (format: PairingExportFormat) => void;
  fromFile: () => void;
  fromClipboard: () => void;
  feedback?: VirtualNode;
};

export function PairingView({
  directMode,
  mode,
  onSelect,
  busy,
  connected,
  lockdownConnected = false,
  importDisabled,
  record,
  onSaved,
  onClose,
  onRemove,
  onExport,
  fromFile,
  fromClipboard,
  feedback,
}: Props) {
  // Wait for the format picker to close before presenting ShareSheet or DocumentPicker.
  async function chooseExport() {
    const format = await Navigation.present<PairingExportFormat | undefined>({
      element: <ExportPicker />,
      modalPresentationStyle: "pageSheet",
    });
    if (format) onExport(format);
  }
  return (
    <Page
      title={tx("配对", "Pair Device")}
      barItems={
        onClose
          ? {
              cancellationAction: (
                <Button title={tx("关闭", "Close")} systemImage="xmark" labelStyle="iconOnly" action={onClose} />
              ),
            }
          : undefined
      }
    >
      <Panel>
        <Picker
          title={tx("配对类型", "Pairing Type")}
          labelsHidden
          pickerStyle="segmented"
          value={mode}
          disabled={busy}
          onChanged={(next: string) => {
            if (!busy) onSelect(next === "lockdown" ? "lockdown" : "rp");
          }}
        >
          <Text tag="rp">RP Pairing</Text>
          <Text tag="lockdown">Lockdownd</Text>
        </Picker>
      </Panel>
      {mode === "lockdown" ? (
        <LockdownPanel
          busy={busy}
          connected={lockdownConnected}
          fromFile={fromFile}
          onRemove={onRemove}
          feedback={feedback}
        />
      ) : (
        <VStack spacing={15} alignment="leading">
          {!directMode ? <PairingResult /> : null}
          {directMode ? (
            <Panel>
              <Text font="footnote" foregroundStyle={detail}>
                {tx(
                  "如需本机配对，请先在连接设置中选择回环方式。",
                  "Select a loopback method in Connection Settings to pair on this device.",
                )}
              </Text>
            </Panel>
          ) : (
            <PairingActions busy={busy} connected={connected} onSaved={onSaved} />
          )}
          {record ? (
            <Panel
              controls
              header={<Text>{tx("当前记录", "Current Record")}</Text>}
              footer={<Text>{tx("四种 RSD 方式共用这份 RP 记录。", "All four RSD methods use this RP record.")}</Text>}
            >
              <HStack spacing={12} padding={{ vertical: 9 }}>
                <Image systemName="iphone" font="title" foregroundStyle={accent} />
                <VStack alignment="leading" spacing={4}>
                  <Text font="headline">{record.deviceName || tx("已配对的设备", "Paired Device")}</Text>
                  <Text font="caption" fontDesign="monospaced" foregroundStyle={detail} textSelection>
                    {record.identifier}
                  </Text>
                </VStack>
                <Spacer minLength={2} />
                <Image systemName="checkmark.circle.fill" foregroundStyle={success} />
              </HStack>
              <Button buttonStyle={secondaryButton} action={chooseExport} disabled={busy}>
                <Line label={exportTitle()} icon="square.and.arrow.up" arrow />
              </Button>
              <Action
                destructive
                label={tx("移除配对记录", "Remove Pairing Record")}
                icon="trash"
                disabled={busy || connected}
                action={onRemove}
              />
            </Panel>
          ) : null}
          {feedback}
          <Panel
            controls
            header={<Text>{tx("导入配对记录", "Import Pairing Record")}</Text>}
            footer={
              <Text>
                {tx(
                  "支持 XML、二进制 plist、JSON 及复合配对文件。",
                  "Supports XML, binary plist, JSON and composite files.",
                )}
              </Text>
            }
          >
            <Action
              label={tx("从文件导入", "Import from File")}
              icon="folder"
              disabled={importDisabled}
              action={fromFile}
            />
            <Action
              label={tx("从剪贴板粘贴", "Paste from Clipboard")}
              icon="doc.on.clipboard"
              disabled={importDisabled}
              action={fromClipboard}
            />
          </Panel>
          <PairingLog />
        </VStack>
      )}
    </Page>
  );
}

function LockdownPanel({
  busy,
  connected,
  fromFile,
  onRemove,
  feedback,
}: Pick<Props, "busy" | "connected" | "fromFile" | "onRemove" | "feedback">) {
  const record = lockdownSummary();
  return (
    <VStack spacing={15} alignment="leading">
      <Panel
        header={<Text>Lockdownd</Text>}
        footer={
          <Text>
            {tx(
              "离线验证仅检查文件，无法确认设备信任。请在首页选择「Lockdownd 直连」并运行「验证一次」或连接。",
              "Offline checks validate the file only. Select Lockdownd Direct on the home screen to verify device trust or connect.",
            )}
          </Text>
        }
      >
        <Line
          icon="doc.text"
          label={tx("配对记录", "Pairing Record")}
          value={
            record?.unreadable
              ? tx("记录损坏", "Invalid record")
              : record
                ? record.checked
                  ? tx("离线验证通过", "Offline checks passed")
                  : tx("已导入，未验证", "Imported, unverified")
                : tx("未导入", "Not imported")
          }
        />
        {record && (record.name || record.model) ? (
          <Line icon="iphone" label={tx("设备", "Device")} value={record.name || record.model} />
        ) : null}
      </Panel>
      {feedback}
      <Panel
        controls
        footer={
          <Text>
            {tx(
              "支持 Lockdownd 和复合配对文件。记录分开保存在本脚本的钥匙串中。",
              "Import a Lockdownd or composite pairing file. Records are kept separately in this script’s Keychain.",
            )}
          </Text>
        }
      >
        <Action label={tx("从文件导入", "Import from File")} icon="folder" disabled={busy} action={fromFile} />
        {record ? (
          <Action
            label={tx("移除 Lockdownd 记录", "Remove Lockdownd Record")}
            icon="trash"
            destructive
            disabled={busy || connected}
            action={onRemove}
          />
        ) : null}
      </Panel>
    </VStack>
  );
}

const exportTitle = () => tx("导出配对记录", "Export Pairing Record");

function ExportPicker() {
  const dismiss = Navigation.useDismiss();
  return (
    <NavigationStack presentationDetents={["medium", "large"]} presentationDragIndicator="visible">
      <Page
        title={exportTitle()}
        barItems={{
          cancellationAction: (
            <Button title={tx("关闭", "Close")} systemImage="xmark" labelStyle="iconOnly" action={() => dismiss()} />
          ),
        }}
      >
        <Panel
          controls
          footer={
            <Text>
              {tx(
                "导出的文件含有配对私钥，请妥善保存。",
                "This file contains the pairing private key. Store it securely.",
              )}
            </Text>
          }
        >
          {PAIRING_EXPORT_FORMATS.map((format) => (
            <Button key={format.id} buttonStyle={secondaryButton} action={() => dismiss(format.id)}>
              <HStack
                spacing={12}
                padding={{ vertical: 7 }}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
                contentShape="rect"
              >
                <Image systemName="square.and.arrow.up" foregroundStyle={accent} />
                <VStack alignment="leading" spacing={3}>
                  <Text>{format.label}</Text>
                  <Text font="caption" foregroundStyle={detail}>
                    {format.detail}
                  </Text>
                </VStack>
              </HStack>
            </Button>
          ))}
        </Panel>
      </Page>
    </NavigationStack>
  );
}
