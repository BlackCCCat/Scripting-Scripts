import { Button, HStack, Image, Navigation, NavigationStack, Spacer, Text, VStack, type VirtualNode } from "scripting";
import { tx } from "../core/i18n";
import { PAIRING_EXPORT_FORMATS, type PairingExportFormat, type PairingRecord } from "../core/pairing";
import { Action, accent, detail, Line, Page, Panel, success, secondaryButton } from "./Glass";
import { PairingActions } from "./PairingActions";
import { PairingLog, PairingResult } from "./PairingFeedback";

type Props = {
  busy: boolean;
  connected: boolean;
  importDisabled: boolean;
  record: PairingRecord | null;
  onSaved: () => void;
  onClose?: () => void;
  onRemove?: () => void;
  onExport: (format: PairingExportFormat) => void;
  fromFile: () => void;
  fromClipboard: () => void;
  feedback?: VirtualNode;
};

export function PairingView({
  busy,
  connected,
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
              cancellationAction: <Button title={tx("关闭", "Close")} systemImage="xmark" labelStyle="iconOnly" action={onClose} />,
            }
          : undefined
      }
    >
      <PairingResult />
      <PairingActions busy={busy} connected={connected} onSaved={onSaved} />
      {record ? (
        <Panel
          controls
          header={<Text>{tx("当前记录", "Current Record")}</Text>}
          footer={<Text>{tx("记录保存在钥匙串中，所有连接方式共用。", "All methods share this record in the Keychain.")}</Text>}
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
          {onRemove ? (
            <Action
              destructive
              label={tx("移除配对记录", "Remove Pairing Record")}
              icon="trash"
              disabled={busy || connected}
              action={onRemove}
            />
          ) : null}
        </Panel>
      ) : null}
      {feedback}
      <Panel
        controls
        header={<Text>{tx("导入配对记录", "Import Pairing Record")}</Text>}
        footer={<Text>{tx("支持 XML、二进制 plist 和 JSON。", "Supports XML, binary plist and JSON.")}</Text>}
      >
        <Action label={tx("从文件导入", "Import from File")} icon="folder" disabled={importDisabled} action={fromFile} />
        <Action
          label={tx("从剪贴板粘贴", "Paste from Clipboard")}
          icon="doc.on.clipboard"
          disabled={importDisabled}
          action={fromClipboard}
        />
      </Panel>
      <PairingLog />
    </Page>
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
          cancellationAction: <Button title={tx("关闭", "Close")} systemImage="xmark" labelStyle="iconOnly" action={() => dismiss()} />,
        }}
      >
        <Panel
          controls
          footer={
            <Text>{tx("导出的文件含有配对私钥，请妥善保存。", "This file contains the pairing private key. Store it securely.")}</Text>
          }
        >
          {PAIRING_EXPORT_FORMATS.map((format) => (
            <Button key={format.id} buttonStyle={secondaryButton} action={() => dismiss(format.id)}>
              <HStack spacing={12} padding={{ vertical: 7 }} frame={{ maxWidth: "infinity", alignment: "leading" }} contentShape="rect">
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
