import { Button, List, NavigationLink, Section, Text, VStack } from "scripting";
import { benchmark, snapshot } from "../kit/python";
import { deviceHub, type Session } from "../kit/hub";
import type { Tunnel } from "../kit/bridge";
import { tx } from "../core/i18n";
import { Row, Working, useSession } from "./TunnelState";

function ServicesPage() {
  const { active } = useSession();
  return (
    <List navigationTitle={tx("RSD 服务", "RSD Services")} navigationBarTitleDisplayMode="inline">
      {active ? (
        Array.from(active.services)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([name, port]) => (
            <VStack key={name} alignment="leading" spacing={3}>
              <Text>{name}</Text>
              <Text font="caption" foregroundStyle="secondaryLabel">
                {tx("端口", "Port") + " " + port}
              </Text>
            </VStack>
          ))
      ) : (
        <Text>{tx("连接已结束", "Connection ended")}</Text>
      )}
    </List>
  );
}

export function ServiceDirectory({ active }: { active: Session }) {
  const info = active.backend === "python" ? active.info : undefined;
  return (
    <Section
      header={<Text>{tx("服务验证", "Service Verification")}</Text>}
      footer={info ? <Text>{`[${info.serverAddress}]:${info.serverRSDPort} · ${info.cipher}`}</Text> : undefined}
    >
      <NavigationLink destination={<ServicesPage />}>
        <Row label={tx("RSD 服务", "RSD Services")} value={String(active.services.size)} />
      </NavigationLink>
    </Section>
  );
}

export function SpeedTest({ active }: { active: Tunnel }) {
  const { measurement, busy } = snapshot();
  const measuring = measurement?.status === "running";
  const sample = measurement?.status === "complete" ? measurement.sample : undefined;
  return (
    <Section
      header={<Text>{tx("隧道测速", "Tunnel Speed Test")}</Text>}
      footer={
        <Text>
          {tx(
            "在当前隧道内新建 TCP 连接并读取一次服务表。有效速率按收到的字节和本次请求耗时计算，小响应也包含等待时间。",
            "Opens a new TCP connection in this tunnel and reads the RSD directory once. The receive rate includes time spent waiting for this small response.",
          )}
        </Text>
      }
    >
      <Button
        title={tx("开始测速", "Run Speed Test")}
        disabled={busy || deviceHub.busy}
        systemImage="speedometer"
        action={() => {
          if (deviceHub.current === active && !deviceHub.busy) void benchmark(active);
        }}
      />
      {measuring ? <Working note={tx("正在读取 RSD 服务表…", "Reading the RSD directory…")} /> : null}
      {measurement?.status === "failed" ? (
        <Text foregroundStyle="systemRed">
          {measurement.error === "RSD benchmark timed out"
            ? tx("测速超时：20 秒内未完成 RSD 握手。", "Speed test timed out: the RSD handshake did not finish within 20 seconds.")
            : tx("测速失败：", "Speed test failed: ") + measurement.error}
        </Text>
      ) : null}
      {sample ? <Row label={tx("TCP 建连", "TCP Connect")} value={sample.connectMs.toFixed(1) + " ms"} /> : null}
      {sample ? <Row label={tx("RSD 读取", "RSD Read")} value={sample.exchangeMs.toFixed(1) + " ms"} /> : null}
      {sample ? <Row label={tx("接收数据", "Received")} value={sample.bytes + " B"} /> : null}
      {sample ? (
        <Row
          label={tx("有效接收速率", "Effective Receive Rate")}
          value={(sample.bytes / 1024 / (sample.exchangeMs / 1000)).toFixed(1) + " KiB/s"}
        />
      ) : null}
    </Section>
  );
}

export function ScriptCommands() {
  return (
    <Section
      header={<Text>{tx("给其他脚本", "For Other Scripts")}</Text>}
      footer={
        <Text>
          {tx(
            "两种 RSD 方式共用这些命令。通过 ScriptSession.call 调用 Loopback，配对记录保存在本脚本的钥匙串中。",
            "Both RSD methods share these commands. Call Loopback via ScriptSession.call. Pairing stays in this script’s Keychain.",
          )}
        </Text>
      }
    >
      <Row label={tx("调用名称", "Script Name")} value="Loopback" />
      <Row label={tx("查询状态", "Check Status")} value="status" />
      <Row label={tx("建立或复用", "Open or Reuse")} value="ensureTunnel" />
      <Row label={tx("服务列表", "Service Directory")} value="listServices" />
      <Row label={tx("打开服务通道", "Open Service Channel")} value="openServiceChannel" />
      <Row label={tx("释放连接", "Release Connection")} value="releaseTunnel" />
    </Section>
  );
}
