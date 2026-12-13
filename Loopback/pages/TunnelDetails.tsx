import { Button, List, NavigationLink, Section, Text, VStack } from "scripting";
import { benchmark, benchmarkUpload } from "../kit/python";
import { deviceHub, type Session } from "../kit/hub";
import { AFC } from "../kit/bridge";
import { debugLog } from "../core/debug";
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

// Resolve the live handle at tap time. A rendered row can hold a different
// object for the same session, or an old action after a reconnect.
function startTest(kind: "benchmark" | "upload", sessionId: string) {
  const tunnel = deviceHub.current;
  if (tunnel?.backend !== "python" || tunnel.id !== sessionId) {
    debugLog(kind, "Ignored a tap from an expired session");
    return;
  }
  if (deviceHub.busy) {
    debugLog(kind, "Connection is changing");
    return;
  }
  if (kind === "benchmark") void benchmark(tunnel);
  else void benchmarkUpload(tunnel);
}

function testError(error: string, upload: boolean) {
  if (error.includes("Connection refused") || error.includes("Received RST packet")) {
    return tx("设备拒绝了服务连接。请断开隧道，重新连接后再试。", "The device refused the service connection. Disconnect and reconnect the tunnel before retrying.");
  }
  if (error === "Service check-in timed out") return tx("连接或服务握手超时。", "Connection or service check-in timed out.");
  if (error === "No supported check-in service") return tx("当前设备没有可用于测速的服务。", "No supported service is available for this test.");
  if (error === "timeout") return tx("上传测速超时。", "Upload test timed out.");
  return (upload ? tx("上传测速失败", "Upload test failed") : tx("测速失败", "Speed test failed")) + " · " + error;
}

export function SpeedTest() {
  const { active, measurement, busy } = useSession();
  if (active?.backend !== "python") return null;
  const sessionId = active.id;
  const measuring = measurement?.status === "running";
  const sample = measurement?.status === "complete" ? measurement.sample : undefined;
  return (
    <Section
      header={<Text>{tx("隧道测速", "Tunnel Speed Test")}</Text>}
      footer={
        <Text>
          {tx(
            "使用已发现的服务测量 TCP 建连和服务握手耗时，不刷新服务表。接收速率仅反映这次小响应。",
            "Measures TCP connection and check-in with an advertised service without refreshing the directory. The rate covers only this small response.",
          )}
        </Text>
      }
    >
      <Button
        title={tx("开始测速", "Run Speed Test")}
        disabled={busy}
        systemImage="speedometer"
        action={() => startTest("benchmark", sessionId)}
      />
      {measuring ? <Working note={tx("正在连接并验证服务…", "Checking in with the service…")} /> : null}
      {measurement?.status === "failed" ? (
        <Text foregroundStyle="systemRed">
          {testError(measurement.error, false)}
        </Text>
      ) : null}
      {sample ? <Row label={tx("TCP 建连", "TCP Connect")} value={sample.connectMs.toFixed(1) + " ms"} /> : null}
      {sample ? <Row label={tx("服务握手", "Service Check-in")} value={sample.exchangeMs.toFixed(1) + " ms"} /> : null}
      {sample ? <Row label={tx("接收数据", "Received")} value={sample.bytes + " B"} /> : null}
      {sample && sample.exchangeMs > 0 ? (
        <Row
          label={tx("有效接收速率", "Effective Receive Rate")}
          value={(sample.bytes / 1024 / (sample.exchangeMs / 1000)).toFixed(1) + " KiB/s"}
        />
      ) : null}
    </Section>
  );
}

export function UploadSpeedTest() {
  const { active, upload, busy } = useSession();
  if (active?.backend !== "python") return null;
  const sessionId = active.id;
  const sample = upload?.sample;
  const available = active.services.has(AFC);
  const mib = 1024 * 1024;
  const speed = sample?.seconds ? (sample.sent / mib / sample.seconds).toFixed(2) + " MiB/s" : "";
  return (
    <Section
      header={<Text>{tx("上传测速", "Upload Test")}</Text>}
      footer={<Text>{available
        ? tx("通过 AFC 写入 32 MiB 临时文件，测试后自动删除。为减少干扰，请避开安装或传输任务。",
             "Writes a 32 MiB temporary file over AFC and removes it after testing. Run while other transfers are idle.")
        : tx("当前设备未提供 AFC 服务。", "AFC is unavailable on this device.")}</Text>}
    >
      <Button
        title={tx("测试上传速度", "Test Upload Speed")}
        systemImage="arrow.up.circle"
        disabled={!available || busy}
        action={() => startTest("upload", sessionId)}
      />
      {upload?.running ? (
        <Working note={!sample?.sent ? tx("正在准备上传…", "Preparing upload…")
          : sample.sent === sample.total ? tx("正在清理临时文件…", "Removing the temporary file…")
          : tx("已写入 ", "Written ") + sample.sent / mib + " / " + sample.total / mib + " MiB"} />
      ) : null}
      {upload?.error ? (
        <Text foregroundStyle="systemRed">{testError(upload.error, true)}</Text>
      ) : null}
      {sample?.remaining ? (
        <Text foregroundStyle="systemRed">{tx("未能确认临时文件已删除", "Could not confirm file removal") + "\n" + sample.remaining}</Text>
      ) : null}
      {sample && speed && !upload?.error ? (
        <Row label={tx("平均上传速度", "Average Upload")} value={speed} />
      ) : null}
      {sample?.done && !upload?.error ? (
        <Row label={tx("单块峰值", "Peak per Block")} value={sample.peak.toFixed(2) + " MiB/s"} />
      ) : null}
      {sample?.done && !upload?.error ? (
        <Row label={tx("写入耗时", "Write Time")} value={sample.sent / mib + " MiB · " + sample.seconds.toFixed(2) + " s"} />
      ) : null}
      {sample?.sndMss ? <Row label={tx("MTU / 发送 MSS", "MTU / Send MSS")} value={sample.mtu + " / " + sample.sndMss + " B"} /> : null}
      {sample?.window != null ? <Row label={tx("发送窗口", "Send Window")} value={sample.window + " B"} /> : null}
      {sample?.readSize ? <Row label={tx("转发块上限", "Read Limit")} value={sample.readSize / 1024 + " KiB"} /> : null}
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
            "各 RSD 连接方式共用这些命令。通过 ScriptSession.call 调用 Loopback，配对记录保存在本脚本的钥匙串中。",
            "All RSD methods share these commands. Call Loopback via ScriptSession.call. Pairing stays in this script’s Keychain.",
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
