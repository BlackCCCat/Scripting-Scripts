import { Button, HStack, Image, List, ProgressView, Section, Spacer, Text, VStack, useState } from "scripting";
import { benchmark, benchmarkUpload } from "../kit/python";
import { deviceHub } from "../kit/hub";
import { AFC } from "../kit/bridge";
import { debugLog } from "../core/debug";
import { tx } from "../core/i18n";
import { Row, Working, useSession } from "./TunnelState";
import { accent, Backdrop, detail, listRowBackground, Page, Panel, success, surface, secondaryButton, primaryButton } from "./Glass";

export function ServicesPage() {
  const { active } = useSession();
  const [query, setQuery] = useState("");
  const filter = query.trim().toLowerCase();
  const info = active?.backend === "python" ? active.info : undefined;
  const services = Array.from(active?.services ?? [])
    .filter(([name, port]) => name.toLowerCase().includes(filter) || String(port).includes(filter))
    .sort(([a], [b]) => a.localeCompare(b));
  return (
    <List
      navigationTitle={tx("RSD 服务", "RSD Services")}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      scrollContentBackground="hidden"
      background={<Backdrop />}
      searchable={{ value: query, onChanged: setQuery, prompt: tx("搜索服务名称或端口", "Search name or port") }}
    >
      {!active ? (
        <Text listRowBackground={listRowBackground()}>{tx("连接已结束", "Connection ended")}</Text>
      ) : (
        <Section
          header={
            <VStack alignment="leading" spacing={9} padding={{ vertical: 8 }}>
              <HStack>
                <Text font="headline" foregroundStyle="label">
                  {tx(`${active.services.size} 个服务`, `${active.services.size} services`)}
                </Text>
                <Spacer />
                <Text foregroundStyle={success}>{tx("已连接", "Connected")}</Text>
              </HStack>
              {info ? (
                <Text font="caption" fontDesign="monospaced" foregroundStyle={detail}>
                  {`[${info.serverAddress}]:${info.serverRSDPort}\n${info.tls} · ${info.cipher}`}
                </Text>
              ) : null}
              <HStack>
                <Text>{tx("服务名称", "Service")}</Text>
                <Spacer />
                <Text>{tx("端口", "Port")}</Text>
              </HStack>
            </VStack>
          }
        >
          {services.length ? (
            services.map(([name, port]) => (
              <HStack
                spacing={10}
                key={name}
                fontDesign="monospaced"
                font="footnote"
                frame={{ minHeight: 36 }}
                listRowBackground={listRowBackground()}
              >
                <Text fixedSize={{ horizontal: false, vertical: true }}>{name}</Text>
                <Spacer minLength={2} />
                <Text fixedSize foregroundStyle={detail}>
                  {String(port)}
                </Text>
              </HStack>
            ))
          ) : (
            <Text listRowBackground={listRowBackground()}>{tx("未找到匹配的服务", "No matching services")}</Text>
          )}
        </Section>
      )}
    </List>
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
    return tx(
      "设备拒绝了服务连接。请断开隧道，重新连接后再试。",
      "The device refused the service connection. Disconnect and reconnect the tunnel before retrying.",
    );
  }
  if (error === "Service check-in timed out") return tx("连接或服务握手超时。", "Connection or service check-in timed out.");
  if (error === "No supported check-in service")
    return tx("当前设备没有可用于测速的服务。", "No supported service is available for this test.");
  if (error === "timeout") return tx("上传测速超时。", "Upload test timed out.");
  return (upload ? tx("上传测速失败", "Upload test failed") : tx("测速失败", "Speed test failed")) + " · " + error;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <VStack spacing={4} alignment="leading" frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <Text font="caption" foregroundStyle={detail}>
        {label}
      </Text>
      <Text font="headline" monospacedDigit>
        {value}
      </Text>
    </VStack>
  );
}

export function SpeedPage() {
  const { active, measurement, upload, busy } = useSession();
  const title = tx("连接测速", "Speed Tests");
  if (active?.backend !== "python")
    return (
      <Page title={title}>
        <Panel>
          <Text>{tx("当前隧道不可用于测速，请返回首页。", "Speed tests are unavailable. Return to the home screen.")}</Text>
        </Panel>
      </Page>
    );

  const id = active.id;
  const timing = measurement?.status === "complete" ? measurement.sample : undefined;
  const sample = upload?.sample;
  const recent = upload?.running && sample && sample.sent < sample.total ? upload.bytesPerSecond : undefined;
  const available = active.services.has(AFC);
  const mib = 1024 * 1024;
  return (
    <Page title={title}>
      <Panel
        controls
        header={<Text>{tx("隧道测速", "Tunnel Speed Test")}</Text>}
        footer={
          <Text>
            {tx(
              "使用已有服务测试建连和握手。接收速率只反映本次小响应。",
              "Uses an existing service. The rate covers only this small response.",
            )}
          </Text>
        }
      >
        <HStack>
          <Text font="headline">{tx("服务握手", "Service Check-in")}</Text>
          <Spacer />
          <Button
            title={timing ? tx("重新测速", "Retest") : tx("开始测速", "Run Test")}
            buttonStyle={secondaryButton}
            disabled={busy}
            action={() => startTest("benchmark", id)}
          />
        </HStack>
        {measurement?.status === "running" ? <Working note={tx("正在连接并验证服务…", "Checking in with the service…")} /> : null}
        {measurement?.status === "failed" ? <Text foregroundStyle="systemRed">{testError(measurement.error, false)}</Text> : null}
        {timing ? (
          <HStack padding={{ vertical: 8 }}>
            <Metric label={tx("TCP 建连", "TCP Connect")} value={timing.connectMs.toFixed(1) + " ms"} />
            <Metric label={tx("服务握手", "Service Check-in")} value={timing.exchangeMs.toFixed(1) + " ms"} />
          </HStack>
        ) : null}
        {timing ? (
          <HStack font="footnote" foregroundStyle={detail}>
            <Text>{tx("接收 ", "Received ") + timing.bytes + " B"}</Text>
            <Spacer />
            {timing.exchangeMs > 0 ? (
              <Text>{tx("有效速率 ", "Rate ") + (timing.bytes / 1024 / (timing.exchangeMs / 1000)).toFixed(1) + " KiB/s"}</Text>
            ) : null}
          </HStack>
        ) : null}
      </Panel>
      <Panel
        controls
        header={<Text>{tx("上传测速", "Upload Test")}</Text>}
        footer={
          <Text>
            {available
              ? tx(
                  "测试后自动删除临时文件。请避开安装或传输任务。",
                  "The file is removed after testing. Run while other transfers are idle.",
                )
              : tx("当前设备未提供 AFC 服务。", "AFC is unavailable on this device.")}
          </Text>
        }
      >
        <HStack>
          <VStack alignment="leading" spacing={3}>
            <Text font="headline">{tx("AFC 写入", "AFC Write")}</Text>
            <Text font="caption" foregroundStyle={detail}>
              {tx("32 MiB 临时文件", "32 MiB temporary file")}
            </Text>
          </VStack>
          <Spacer />
          <Button
            title={upload?.running ? tx("上传中…", "Uploading…") : sample?.done ? tx("重新测试", "Retest") : tx("开始上传", "Start Upload")}
            buttonStyle={primaryButton}
            disabled={!available || busy}
            action={() => startTest("upload", id)}
          />
        </HStack>
        {upload?.running ? (
          sample && sample.total > 0 && sample.sent < sample.total ? (
            <VStack spacing={8} padding={{ vertical: 6 }}>
              <ProgressView progressViewStyle="linear" value={sample.sent} total={sample.total} />
              <Row
                label={tx("已写入 ", "Written ") + sample.sent / mib + " / " + sample.total / mib + " MiB"}
                value={Math.round((100 * sample.sent) / sample.total) + "%"}
              />
            </VStack>
          ) : (
            <Working
              note={sample?.sent ? tx("正在清理临时文件…", "Removing the temporary file…") : tx("正在准备上传…", "Preparing upload…")}
            />
          )
        ) : null}
        {upload?.error ? <Text foregroundStyle="systemRed">{testError(upload.error, true)}</Text> : null}
        {sample?.remaining ? (
          <Text foregroundStyle="systemRed">
            {tx("未能确认临时文件已删除", "Could not confirm file removal") + "\n" + sample.remaining}
          </Text>
        ) : null}
        {sample && sample.seconds > 0 && !upload?.error ? (
          <VStack alignment="leading" spacing={3} padding={{ vertical: 8 }}>
            <Text font="caption" foregroundStyle={detail}>
              {recent != null ? tx("近期上传速度", "Recent Upload Speed") : tx("平均上传速度", "Average Upload")}
            </Text>
            <HStack alignment="firstTextBaseline">
              <Text font="largeTitle" fontWeight="bold" monospacedDigit>
                {((recent ?? sample.sent / sample.seconds) / mib).toFixed(2)}
              </Text>
              <Text foregroundStyle={detail}>MiB/s</Text>
            </HStack>
          </VStack>
        ) : null}
        {sample?.done && !upload?.error ? (
          <HStack padding={{ vertical: 8 }}>
            <Metric label={tx("单块峰值", "Peak per Block")} value={sample.peak.toFixed(2) + " MiB/s"} />
            <Metric label={tx("写入耗时", "Write Time")} value={sample.seconds.toFixed(2) + " s"} />
          </HStack>
        ) : null}
      </Panel>
      {sample && (sample.sndMss || sample.window != null || sample.readSize || sample.peakQueued != null) ? (
        <Panel header={<Text>{tx("传输参数", "Transfer Details")}</Text>}>
          {sample.sndMss ? <Row label={tx("MTU / 发送 MSS", "MTU / Send MSS")} value={sample.mtu + " / " + sample.sndMss + " B"} /> : null}
          {sample.window != null ? <Row label={tx("发送窗口", "Send Window")} value={sample.window + " B"} /> : null}
          {sample.readSize ? <Row label={tx("转发块上限", "Read Limit")} value={sample.readSize / 1024 + " KiB"} /> : null}
          {sample.peakQueued != null ? (
            <Row label={tx("发送队列峰值", "Peak Send Queue")} value={Math.ceil(sample.peakQueued / 1024) + " KiB"} />
          ) : null}
        </Panel>
      ) : null}
    </Page>
  );
}

export const scriptApiTitle = () => tx("脚本接口", "Script API");

export function ScriptApiPage() {
  return (
    <Page title={scriptApiTitle()}>
      <HStack spacing={14} padding={18} frame={{ maxWidth: "infinity", alignment: "leading" }} {...surface()}>
        <Image systemName="chevron.left.forwardslash.chevron.right" font="title" foregroundStyle={accent} />
        <VStack spacing={3} alignment="leading">
          <Text font="title2" fontWeight="semibold">
            Loopback
          </Text>
          <Text fontDesign="monospaced" font="footnote" foregroundStyle={detail}>
            ScriptSession.call
          </Text>
        </VStack>
      </HStack>
      <Panel
        header={<Text>{tx("调用命令", "Commands")}</Text>}
        footer={
          <Text>
            {tx(
              "所有 RSD 连接方式共用这些命令。配对记录保存在回环的钥匙串中。",
              "All RSD methods share these commands. Pairing stays in Loopback’s Keychain.",
            )}
          </Text>
        }
      >
        {[
          [tx("查询状态", "Check Status"), "status"],
          [tx("建立或复用", "Open or Reuse"), "ensureTunnel"],
          [tx("服务列表", "Service Directory"), "listServices"],
          [tx("打开服务通道", "Open Service Channel"), "openServiceChannel"],
          [tx("释放连接", "Release Connection"), "releaseTunnel"],
        ].map(([name, command]) => (
          <HStack key={command}>
            <Text>{name}</Text>
            <Spacer minLength={4} />
            <Text fontDesign="monospaced" font="footnote" foregroundStyle={accent} textSelection>
              {command}
            </Text>
          </HStack>
        ))}
      </Panel>
    </Page>
  );
}
