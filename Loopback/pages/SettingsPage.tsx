// 连接设置：隧道来源、对端地址。写共享域，改一处所有脚本都跟着改。
// 页尾仅管理连接日志，配对日志在配对页单独管理。

import { Button, List, Picker, Section, Text, TextField, Toggle, useState } from "scripting";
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
  const [port, setPort] = useState(pairingPort);
  const [portError, setPortError] = useState("");
  const [settings, setSettings] = useState<ConnectionSettings>(() => loadConnectionSettings());
  const [note, setNote] = useState("");
  const [echo, setEcho] = useState(() => debugEcho());
  /** 条数是环形缓冲里的，不会自己变——进页面时读一次，清空后手动归零。 */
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
      title: tx("配对服务端口", "Pairing Service Port"),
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
    <List navigationTitle={tx("连接设置", "Connection Settings")} navigationBarTitleDisplayMode="inline" listStyle="insetGroup">
      <Section
        header={<Text>{tx("隧道来源", "Tunnel Source")}</Text>}
        footer={
          <Text foregroundStyle="tertiaryLabel">
            {disabled ? tx("请在空闲且断开连接后修改来源、地址和端口。", "Disconnect and wait for pending operations to finish before editing the source, address or port.")
              : !canManageVPN() ? tx("此版本无法管理 Scripting VPN，请用外部 VPN 提供回环。", "This build cannot manage Scripting VPN. Use an external VPN for loopback.")
              : tx("所有 RSD 方式共用此设置。Scripting 按需启动本机开发 VPN，可能请求授权并替换外部 VPN。选择代理工具时请自行开启回环。断开隧道不会停止 VPN。",
                "All RSD methods share this setting. Scripting can start LocalDevVPN and may request permission or replace an external VPN. With External VPN, enable loopback in your proxy app. Disconnecting leaves the VPN running.")}
          </Text>
        }
      >
        <Picker
          title={tx("隧道来源", "Tunnel Source")}
          pickerStyle="segmented"
          disabled={disabled}
          value={settings.source}
          onChanged={(value: string) => update({ source: value === "proxyApp" ? "proxyApp" : "builtIn" })}
        >
          <Text tag="builtIn" disabled={!canManageVPN()}>{tx("Scripting 自身", "Scripting")}</Text>
          <Text tag="proxyApp">{tx("代理工具提供", "External VPN")}</Text>
        </Picker>
      </Section>

      <Section
        header={<Text>{tx("对端地址", "Remote Address")}</Text>}
        footer={
          <Text foregroundStyle="tertiaryLabel">
            {tx(`设备配对服务的回环地址。留空或输入无效时使用 ${DEFAULT_HOST}。所有连接方式共用此地址。`,
              `All methods use this pairing address. An empty or invalid address defaults to ${DEFAULT_HOST}.`)}
          </Text>
        }
      >
        <TextField
          title=""
          disabled={disabled}
          value={settings.host}
          prompt={DEFAULT_HOST}
          keyboardType="numbersAndPunctuation"
          onChanged={(value: string) => update({ host: value })}
        />
        <Button disabled={disabled} action={editPort}>
          <Row label={tx("配对服务端口", "Pairing Service Port")} value={String(port)} color="systemBlue" />
        </Button>
        {portError ? <Text font="footnote" foregroundStyle="systemRed">{portError}</Text> : null}
      </Section>

      <IdleSettingsSection />

      <Section
        header={<Text>{tx("连接日志", "Connection Log")}</Text>}
        footer={
          <Text foregroundStyle="tertiaryLabel">
            {note ||
              tx("开关仅控制终端输出。配对日志可在配对页面查看。", "This switch controls terminal output. Pairing logs are on the Pair Device page.")}
          </Text>
        }
      >
        {/* 开关立刻生效，不用重跑脚本：以前要改一行代码再重来一遍，现场早没了 */}
        <Toggle
          title={tx("输出到终端", "Echo to Terminal")}
          value={echo}
          onChanged={(on: boolean) => {
            setDebugEcho(on);
            setEcho(on);
            setNote(on ? tx("✓ 终端输出已开启", "✓ Terminal output on") : tx("✓ 终端输出已关闭", "✓ Terminal output off"));
          }}
        />
        <Button
          title={tx(`复制日志（${count} 条）`, `Copy Log (${count})`)}
          systemImage="doc.on.doc"
          disabled={count === 0}
          action={() => {
            copyWithFeedback(debugLogText());
            setNote(tx("✓ 已复制", "✓ Copied"));
          }}
        />
        <Button
          title={tx("清空日志", "Clear Log")}
          systemImage="trash"
          role="destructive"
          disabled={count === 0}
          action={() => {
            clearDebugLog();
            setCount(0);
            setNote(tx("✓ 已清空", "✓ Cleared"));
          }}
        />
      </Section>
    </List>
  );
}
