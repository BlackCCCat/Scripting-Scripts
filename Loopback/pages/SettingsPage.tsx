// 仅 RP 回环来源和地址共享。Lockdownd 直连保留原有回环设置。
// 页尾仅管理连接日志，配对日志在配对页单独管理。

import { Button, HStack, Picker, Text, TextField, Toggle, useState } from "scripting";
import { Action, Line, Page, Panel, secondaryButton } from "./Glass";
import { clearDebugLog, debugEcho, debugLogCount, debugLogText, setDebugEcho } from "../core/debug";
import { IdleSettingsSection } from "./IdleSettings";
import { copyWithFeedback } from "./common";
import { tx } from "../core/i18n";
import { canManageVPN } from "../kit/backend";
import { connectionLocked, Row, useSession } from "./TunnelState";
import {
  DEFAULT_HOST,
  autoDirectWithoutWifi,
  connectionMethodTitle,
  loadConnectionSettings,
  lockdownPreview,
  selectConnectionMethod,
  setAutoDirectWithoutWifi,
  pairingPort,
  savePairingPort,
  saveConnectionSettings,
  type ConnectionSettings,
} from "../kit/settings";

export function SettingsPage({ onChanged }: { onChanged: () => void }) {
  const { active, busy } = useSession();
  const disabled = !!active || busy;
  const supportsVPN = canManageVPN();
  const methodTitle = tx("连接方式", "Connection Method");
  const directSelected = lockdownPreview();
  const addressTitle = tx("对端地址", "Remote Address");
  const portTitle = tx("配对服务端口", "Pairing Service Port");
  const [port, setPort] = useState(pairingPort);
  const [methodError, setMethodError] = useState("");
  const [portError, setPortError] = useState("");
  const [settings, setSettings] = useState<ConnectionSettings>(() => loadConnectionSettings());
  const [autoDirect, setAutoDirect] = useState(() => autoDirectWithoutWifi());
  const [note, setNote] = useState("");
  const [echo, setEcho] = useState(() => debugEcho());
  const [count, setCount] = useState(() => debugLogCount());

  function changeMethod(value: string) {
    if (connectionLocked() || (value !== "builtIn" && value !== "proxyApp" && value !== "lockdown")) return;
    if (!selectConnectionMethod(value)) {
      setMethodError(tx("无法保存连接方式，请重试。", "Could not save the connection method. Try again."));
      return;
    }
    setMethodError("");
    setSettings(loadConnectionSettings());
    setPortError("");
    onChanged();
  }

  function editHost(host: string) {
    if (connectionLocked() || lockdownPreview()) return;
    const next = { ...settings, host };
    setSettings(next);
    saveConnectionSettings(next);
    onChanged();
  }

  async function editPort() {
    if (connectionLocked() || lockdownPreview()) return;
    const input = await Dialog.prompt({
      title: portTitle,
      message: tx("默认端口为 49152。", "The default port is 49152."),
      defaultValue: String(port),
      keyboardType: "numberPad",
      selectAll: true,
    });
    if (input === null || connectionLocked() || lockdownPreview()) return;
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
        footer={
          <Text>
            {disabled
              ? tx("断开连接并等待操作完成后可修改设置。", "Disconnect and wait for pending operations to finish before editing.")
              : directSelected
                ? tx(
                    "通过 Wi-Fi 或个人热点直连 lockdownd，无需 VPN 或代理回环。其他脚本未主动连接时仍沿用已保存的 RSD 设置。",
                    "Connects directly to lockdownd over Wi-Fi or Personal Hotspot without VPN or proxy loopback. Other scripts still use saved RSD settings when idle.",
                  )
                : !supportsVPN
                  ? tx(
                      "此版本无法管理 Scripting VPN，请用外部 VPN 提供回环。",
                      "This version requires an external VPN for loopback.",
                    )
                  : settings.source === "proxyApp"
                    ? autoDirect
                      ? tx(
                          "连接 Wi-Fi 时使用代理工具回环；无 Wi-Fi 时自动尝试 Lockdownd 直连（需开启个人热点并导入 Lockdownd 记录）。",
                          "Uses Proxy App on Wi-Fi, or Lockdownd Direct without Wi-Fi (requires Personal Hotspot and a Lockdownd record).",
                        )
                      : tx("请先在代理工具中开启回环。", "Enable loopback in your proxy app.")
                    : tx(
                        "按需启动本机开发 VPN，可能请求授权并替换外部 VPN。断开隧道不会停止 VPN。",
                        "LocalDevVPN may request permission and replace an external VPN. Disconnecting leaves the VPN running.",
                      )}
            {!disabled && !directSelected
              ? tx(` 留空或无效时使用 ${DEFAULT_HOST}。`, ` Empty or invalid addresses default to ${DEFAULT_HOST}.`)
              : ""}
          </Text>
        }
      >
        <Line icon="network" label={methodTitle}>
          <Picker
            title={methodTitle}
            pickerStyle="menu"
            labelsHidden
            disabled={disabled}
            value={directSelected ? "lockdown" : settings.source}
            onChanged={changeMethod}
            lineLimit={1}
            fixedSize={{ horizontal: true, vertical: false }}
            layoutPriority={1}
          >
            <Text tag="builtIn" disabled={!supportsVPN} lineLimit={1} minScaleFactor={0.85}>
              {connectionMethodTitle("builtIn")}
            </Text>
            <Text tag="proxyApp" lineLimit={1} minScaleFactor={0.85}>
              {connectionMethodTitle("proxyApp")}
            </Text>
            <Text tag="lockdown" lineLimit={1} minScaleFactor={0.85}>
              {connectionMethodTitle("lockdown")}
            </Text>
          </Picker>
        </Line>
        {methodError ? (
          <Text font="footnote" foregroundStyle="systemRed">
            {methodError}
          </Text>
        ) : null}
        {!directSelected && settings.source === "proxyApp" ? (
          <Toggle
            title={tx("无 Wi-Fi 时自动直连", "Direct Mode Without Wi-Fi")}
            disabled={disabled}
            value={autoDirect}
            onChanged={(on: boolean) => {
              if (connectionLocked()) return;
              setAutoDirectWithoutWifi(on);
              setAutoDirect(on);
              onChanged();
            }}
          />
        ) : null}
        {!directSelected ? (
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
              onChanged={editHost}
            />
          </HStack>
        ) : null}
        {!directSelected ? (
          <Button buttonStyle={secondaryButton} disabled={disabled} action={editPort}>
            <Row label={portTitle} value={String(port)} color="systemBlue" />
          </Button>
        ) : null}
        {!directSelected && portError ? (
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
