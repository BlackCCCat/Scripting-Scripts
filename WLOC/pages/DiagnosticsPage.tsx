// 仅查询 Loopback 的服务状态，诊断不主动建立隧道。

import {
  NavigationStack,
  List,
  Section,
  VStack,
  HStack,
  Spacer,
  Text,
  Button,
  Image,
  useState,
  useEffect,
  Navigation,
} from "scripting";
import { connectionName, requestLoopback } from "../core/loopback_access";
import { debugLogText, debugLogCount, clearDebugLog } from "../core/debug";
import { exportDebugLog } from "../utils/logExport";
import { openAppSettings } from "../utils/appSettings";

type DiagnosticItem = { label: string; value: string; ok: boolean | null };

export function DiagnosticsPage() {
  const dismiss = Navigation.useDismiss();
  const [items, setItems] = useState<DiagnosticItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [systemLocation, setSystemLocation] = useState<LocationInfo | null>(null);
  const [readingLocation, setReadingLocation] = useState(false);
  const [locationMessage, setLocationMessage] = useState("");
  // 日志条数会随着后台动作变，进页面时取一次、复制/清空后再刷新就够了。
  const [logCount, setLogCount] = useState(debugLogCount());

  async function run() {
    setBusy(true);
    setItems([]);
    setStatus("正在检查 Loopback…");
    try {
      const state = await requestLoopback("status");
      const connected = state.status === "tunnel_open" && state.ready !== false;
      const rows: DiagnosticItem[] = [{
        label: "Loopback",
        value: connected ? "已连接" : state.status === "not_paired" ? "请先在 Loopback 中完成配对" :
          state.status === "paired" ? "已配对，待连接" : "未连接",
        ok: connected ? true : null,
      }];
      if (connected) {
        rows.push({ label: "RSD 连接方式", value: connectionName(state), ok: true });
        if (state.locationAvailable !== undefined) {
          rows.push({ label: "Instruments 定位服务", value: state.locationAvailable ? "可用" : "请检查开发者模式和开发者镜像", ok: state.locationAvailable });
        }
      }
      setItems(rows);
    } catch (error) {
      setItems([{ label: "无法查询 Loopback 状态", value: error instanceof Error ? error.message : String(error), ok: false }]);
    } finally {
      setStatus("");
      setBusy(false);
      setLogCount(debugLogCount());
    }
  }

  async function readSystemLocation() {
    setReadingLocation(true);
    setSystemLocation(null);
    setLocationMessage("");
    try {
      const fix = await Location.requestCurrent({ forceRequest: true });
      setSystemLocation(fix);
      if (!fix) setLocationMessage("系统暂未返回位置。");
    } catch {
      setLocationMessage("位置读取失败，请检查 Scripting 的定位权限。");
    } finally {
      setReadingLocation(false);
    }
  }

  /** 导出实现见 `utils/logExport`——设置主页那个直达入口走的是同一条路。 */
  async function exportLog() {
    setBusy(true);
    try {
      setStatus(await exportDebugLog());
    } catch (error) {
      setStatus(`导出失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void run();
  }, []);

  return (
    <NavigationStack>
      <List
        navigationTitle="连接状态"
        navigationBarTitleDisplayMode="inline"
        toolbar={{
          cancellationAction: <Button title="关闭" action={() => dismiss()} />,
          confirmationAction: <Button title={busy ? "检测中…" : "重新检测"} disabled={busy} action={() => void run()} />,
        }}
      >
        {!!status && (
          <Section>
            <HStack spacing={8}>
              <Image systemName="hourglass" foregroundStyle="secondaryLabel" />
              <Text font="caption" foregroundStyle="secondaryLabel">{status}</Text>
            </HStack>
          </Section>
        )}

        {items.length > 0 && (
          <Section
            header={<Text font="caption" foregroundStyle="secondaryLabel">检测结果</Text>}
            footer={<Text foregroundStyle="secondaryLabel">仅查询 Loopback 当前状态，开始模拟时会自动请求连接。</Text>}
          >
            {items.map((item, index) => (
              <HStack key={`${item.label}-${index}`} frame={{ maxWidth: "infinity" }} spacing={10}>
                <Image
                  systemName={
                    item.ok === null
                      ? "info.circle"
                      : item.ok
                        ? "checkmark.circle.fill"
                        : "xmark.circle.fill"
                  }
                  foregroundStyle={item.ok === null ? "secondaryLabel" : item.ok ? "systemGreen" : "systemRed"}
                  frame={{ width: 22 }}
                />
                <VStack alignment="leading" spacing={2}>
                  <Text font="subheadline" foregroundStyle="label">{item.label}</Text>
                  <Text font="caption2" foregroundStyle="secondaryLabel">{item.value}</Text>
                </VStack>
                <Spacer />
              </HStack>
            ))}
          </Section>
        )}

        <Section
          header={<Text>系统位置实测</Text>}
          footer={<Text>显示系统回报的坐标和采集时间。定位来源字段需用原生 Core Location 读取。</Text>}
        >
          <Button
            title={readingLocation ? "正在读取…" : "读取系统位置"}
            systemImage="location"
            disabled={readingLocation}
            action={() => void readSystemLocation()}
          />
          {systemLocation && (
            <VStack alignment="leading" spacing={4}>
              <Text>{systemLocation.latitude.toFixed(6)}, {systemLocation.longitude.toFixed(6)}</Text>
              <Text font="caption" foregroundStyle="secondaryLabel">
                {new Date(systemLocation.timestamp).toLocaleString()}
              </Text>
            </VStack>
          )}
          {locationMessage ? <Text foregroundStyle="secondaryLabel">{locationMessage}</Text> : null}
        </Section>

        {/*
          一键跳到 Scripting 在「设置」里的那一页。

          实时活动、本地网络、通知三个开关都在那儿，而它们被关掉正是
          「卡片不显示」「找不到设备」最常见的原因。系统设置的深链跳不过去
          （实测全被重定向到 App 列表），这一跳是 iOS 唯一开放的。
        */}
        <Section
          header={<Text font="caption" foregroundStyle="secondaryLabel">权限与开关</Text>}
          footer={
            <Text font="caption2" foregroundStyle="tertiaryLabel">
              实时活动、本地网络、通知都在那一页。
              开发者模式不在这儿——它在「设置 → 隐私与安全性 → 开发者模式」，
              系统不允许应用直接跳过去。
            </Text>
          }
        >
          <Button
            title="打开 Scripting 的设置页"
            systemImage="gear"
            action={() => void openAppSettings()}
          />
        </Section>

        {/*
          运行日志。
          反馈问题时最有用的东西。不连电脑也能拿到——缓冲区常开。
          默认给「导出为文件」：几百条日志贴进聊天窗口谁也读不下去，
          存成 txt 丢过去，对面想看哪段看哪段。
        */}
        <Section
          header={<Text font="caption" foregroundStyle="secondaryLabel">运行日志</Text>}
          footer={
            <Text font="caption2" foregroundStyle="tertiaryLabel">
              记录最近 600 条，满了自动丢最老的；脚本一关全没，不落盘。
              导出和复制都会自动脱敏：坐标只保留 1 位小数、地名和自定义文本打码、
              地址和设备标识只留前缀。密钥材料本来就只记长度。
            </Text>
          }
        >
          <Button
            title={logCount > 0 ? `导出为文件（${logCount} 条）` : "暂无日志"}
            systemImage="square.and.arrow.up"
            disabled={logCount === 0 || busy}
            action={() => void exportLog()}
          />
          <Button
            title="复制到剪贴板"
            systemImage="doc.on.doc"
            disabled={logCount === 0}
            action={() => {
              Pasteboard.setString(debugLogText());
              setStatus(`已复制 ${logCount} 条日志`);
            }}
          />
          <Button
            title="清空日志"
            systemImage="trash"
            role="destructive"
            disabled={logCount === 0}
            action={() => {
              clearDebugLog();
              setLogCount(0);
              setStatus("日志已清空");
            }}
          />
          <Button
            title="刷新条数"
            systemImage="arrow.clockwise"
            action={() => setLogCount(debugLogCount())}
          />
        </Section>

        <Section
          header={<Text font="caption" foregroundStyle="secondaryLabel">连不上时先看这几条</Text>}
        >
          <VStack alignment="leading" spacing={8}>
            <Text font="caption">在 Loopback 中完成配对，确认能连接并读取服务列表。</Text>
            <Text font="caption">如未找到定位服务，请检查「设置 → 隐私与安全性 → 开发者模式」，并在 Loopback 中检查开发者镜像。</Text>
          </VStack>
        </Section>
      </List>
    </NavigationStack>
  );
}
