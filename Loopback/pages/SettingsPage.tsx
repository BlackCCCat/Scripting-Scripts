// 连接设置：隧道来源、对端地址。写共享域，改一处所有脚本都跟着改。
// 页尾仅管理连接日志，配对日志在配对页单独管理。

import { Button, HStack, Picker, Text, TextField, Toggle, useState } from "scripting";
import { Action, Page, Panel, secondaryButton } from "./Glass";
import { clearDebugLog, debugEcho, debugLogCount, debugLogText, setDebugEcho } from "../core/debug";
import { IdleSettingsSection } from "./IdleSettings";
import { copyWithFeedback } from "./common";
import { tx } from "../core/i18n";
import { canManageVPN } from "../kit/backend";
import { connectionLocked, Row, useSession } from "./TunnelState";
import {
  DEFAULT_HOST,
  loadConnectionSettings,
  pairingPort,
  savePairingPort,
  saveConnectionSettings,
  type ConnectionSettings,
} from "../kit/settings";

export function SettingsPage({ onChanged }: { onChanged: () => void }) {
  const { active, busy } = useSession();
  const disabled = !!active || busy;
  const supportsVPN = canManageVPN();
  const sourceTitle = tx("隧道来源", "Tunnel Source");
  const addressTitle = tx("对端地址", "Remote Address");
  const portTitle = tx("配对服务端口", "Pairing Service Port");
  const [port, setPort] = useState(pairingPort);
  const [portError, setPortError] = useState("");
  const [settings, setSettings] = useState<ConnectionSettings>(() => loadConnectionSettings());
  const [note, setNote] = useState("");
  const [echo, setEcho] = useState(() => debugEcho());
  const [count, setCount] = useState(() => debugLogCount());

  function update(patch: Partial<ConnectionSettings>) {
    if (connectionLocked() || (patch.source === "builtIn" && !canManageVPN())) return;
    const next = { ...settings, ...patch };
    setSettings(next);
    saveConnectionSettings(next);
    onChanged();
  }

  async function editPort() {
    if (connectionLocked()) return;
    const input = await Dialog.prompt({
      title: portTitle,
      message: tx("默认端口为 49152。", "The default port is 49152."),
      defaultValue: String(port),
      keyboardType: "numberPad",
      selectAll: true,
    });
    if (input === null || connectionLocked()) return;
    const next = Number(input);
    if (!/^\d{1,5}$/.test(input.trim()) || next < 1 || next > 65535) {
      setPortError(tx("请输入 1 到 65535 之间的端口号。", "Enter a port from 1 to 65535."));
      return;
    }
    savePairingPort(next);
    setPort(next);
    setPortError("");
    onChanged();
  }

  return (
    <Page title={tx("连接设置", "Connection Settings")}>
      <Panel
        controls
        header={<Text>{sourceTitle}</Text>}
        footer={
          <Text>
            {disabled
              ? tx(
                  "断开隧道并等待操作完成后，可修改来源、地址和端口。",
                  "Disconnect and wait for pending operations to finish before editing.",
                )
              : !supportsVPN
                ? tx("此版本无法管理 Scripting VPN，请用外部 VPN 提供回环。", "This version requires an external VPN for loopback.")
                : settings.source === "proxyApp"
                  ? tx(
                      "请先在代理工具中开启回环。所有连接方式共用此设置。",
                      "Enable loopback in your proxy app. All methods share these settings.",
                    )
                  : tx(
                      "按需启动本机开发 VPN，可能请求授权并替换外部 VPN。断开隧道不会停止 VPN。",
                      "LocalDevVPN may request permission and replace an external VPN. Disconnecting leaves the VPN running.",
                    )}
            {!disabled ? tx(` 留空或无效时使用 ${DEFAULT_HOST}。`, ` Empty or invalid addresses default to ${DEFAULT_HOST}.`) : ""}
          </Text>
        }
      >
        <Picker
          title={sourceTitle}
          pickerStyle="segmented"
          disabled={disabled}
          value={settings.source}
          onChanged={(value: string) => update({ source: value === "proxyApp" ? "proxyApp" : "builtIn" })}
        >
          <Text tag="builtIn" disabled={!supportsVPN}>
            {tx("Scripting 自身", "Scripting")}
          </Text>
          <Text tag="proxyApp">{tx("代理工具提供", "External VPN")}</Text>
        </Picker>
        <HStack>
          <Text>{addressTitle}</Text>
          <TextField
            multilineTextAlignment="trailing"
            title={addressTitle}
            labelsHidden
            disabled={disabled}
            value={settings.host}
            prompt={DEFAULT_HOST}
            keyboardType="numbersAndPunctuation"
            onChanged={(value: string) => update({ host: value })}
          />
        </HStack>
        <Button buttonStyle={secondaryButton} disabled={disabled} action={editPort}>
          <Row label={portTitle} value={String(port)} color="systemBlue" />
        </Button>
        {portError ? (
          <Text font="footnote" foregroundStyle="systemRed">
            {portError}
          </Text>
        ) : null}
      </Panel>

      <IdleSettingsSection />

      <Panel
        controls
        header={<Text>{tx("连接日志", "Connection Log")}</Text>}
        footer={
          <Text>
            {note ||
              tx(
                "开关仅控制终端输出。配对日志可在配对页面查看。",
                "This switch controls terminal output. Pairing logs are on the Pair Device page.",
              )}
          </Text>
        }
      >
        <Toggle
          title={tx("输出到终端", "Echo to Terminal")}
          value={echo}
          onChanged={(on: boolean) => {
            setDebugEcho(on);
            setEcho(on);
            setNote(on ? tx("✓ 终端输出已开启", "✓ Terminal output on") : tx("✓ 终端输出已关闭", "✓ Terminal output off"));
          }}
        />
        <Action
          label={tx(`复制日志（${count} 条）`, `Copy Log (${count})`)}
          icon="doc.on.doc"
          disabled={count === 0}
          action={() => {
            copyWithFeedback(debugLogText());
            setNote(tx("✓ 已复制", "✓ Copied"));
          }}
        />
        <Action
          label={tx("清空日志", "Clear Log")}
          icon="trash"
          destructive
          disabled={count === 0}
          action={() => {
            clearDebugLog();
            setCount(0);
            setNote(tx("✓ 已清空", "✓ Cleared"));
          }}
        />
      </Panel>
    </Page>
  );
}
