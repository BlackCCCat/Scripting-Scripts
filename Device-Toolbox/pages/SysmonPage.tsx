import { pageSurface, toolbarIcon } from "./appearance";
import { tr } from "../core/i18n";
import type { DeviceSession } from "rsd-sdk";
import {
  Button,
  Chart,
  HStack,
  LineChart,
  List,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
  useEffect,
  useRef,
  useState,
  type Color,
} from "scripting";
import { describeError } from "../core/debug";
import { monitorProcesses } from "../sdk/remote/sysmon";
import { isTunnelDropped } from "../kit/session";
import { formatBytes } from "../kit/services";
import { memoryBreakdown, type MemoryBreakdown, type SystemSample } from "../kit/sysmon";
import { withKeepAlive } from "../utils/keepalive";

/** 曲线最多留这么多点。1 秒一个点，十分钟。 */
const HISTORY_LIMIT = 600;
const INTERVAL_MS = 1000;
/** 进程表只显示前几名，全列出来几百个进程没法看。 */
const TOP_PROCESSES = 12;

function cpuColor(percent: number | null): Color {
  if (percent === null) return "secondaryLabel";
  if (percent >= 80) return "systemRed";
  if (percent >= 50) return "systemOrange";
  return "systemGreen";
}

/** 内存比 CPU 容忍度低：iOS 常年八九成占用是正常的，所以阈值往上挪。 */
function memoryColor(memory: MemoryBreakdown): Color {
  const percent = (memory.used / memory.total) * 100;
  if (percent >= 95) return "systemRed";
  if (percent >= 85) return "systemOrange";
  return "systemGreen";
}

export function SysmonPage({ session }: { session: DeviceSession }) {
  const [expanded, setExpanded] = useState(false);
  const [latest, setLatest] = useState<SystemSample | null>(null);
  const [cpuMarks, setCpuMarks] = useState<{ label: Date; value: number }[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  async function start() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setLatest(null);
    setCpuMarks([]);
    setRunning(true);
    setError("");
    try {
      // 采样一跑就是几分钟，中途切走不保活就断
      await withKeepAlive("sysmon", async () => {
        await monitorProcesses(session, {
          signal: controller.signal,
          onSample: sample => {
            if (controller.signal.aborted) return;
            setLatest(previous => ({
              ...sample,
              cpuPercent: sample.cpuPercent ?? previous?.cpuPercent ?? null,
              processes: sample.processes.length ? sample.processes : previous?.processes ?? [],
              memory: sample.memory.size ? sample.memory : previous?.memory ?? sample.memory,
            }));
            const value = sample.cpuPercent;
            if (value !== null) setCpuMarks(list => [...list, { label: new Date(sample.at), value }].slice(-HISTORY_LIMIT));
          },
        });
      });
    } catch (failure) {
      if (controller.signal.aborted) return;
      setError(isTunnelDropped(failure) ? tr("连接断开了（锁屏、熄屏、切网络都会断）。点右上角重新开始。") : describeError(failure));
    } finally {
      if (active.current === controller) {
        active.current = null;
        setRunning(false);
      }
    }
  }

  function toggle() {
    if (active.current) active.current.abort();
    else void start();
  }

  const memory = latest ? memoryBreakdown(latest) : null;

  return (
    <List {...pageSurface()}
      navigationTitle={tr("进程占用")}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      toolbar={{
        topBarTrailing: (
          <Button
            {...toolbarIcon(running ? tr("停止") : tr("开始"), running ? "stop.fill" : "play.fill")}
            action={toggle}
          />
        ),
      }}
    >
        <Section
          footer={
            <Text foregroundStyle={error ? "systemRed" : "tertiaryLabel"}>
              {error ||
                (running
                  ? tr("采样中，每 {0} 秒一次，最多留 {1} 分钟", INTERVAL_MS / 1000, HISTORY_LIMIT / 60) +
                    // 设备只给页数、不给页大小，是按总量反推的，写出来免得数字对不上时查不到原因
                    (memory ? tr("。内存按 {0}K 页换算", memory.pageSize / 1024) : "")
                  : tr("点右上角的播放按钮查看排行。数据只保留在内存中，离开后首页仍会更新。"))}
            </Text>
          }
        >
          <HStack>
            <Text>CPU</Text>
            <Spacer />
            <Text font="title3" fontWeight="semibold" foregroundStyle={cpuColor(latest?.cpuPercent ?? null)}>
              {latest?.cpuPercent === null || latest === null ? "—" : `${latest.cpuPercent}%`}
            </Text>
          </HStack>
          {memory ? (
            <HStack>
              <Text>{tr("内存")}</Text>
              <Spacer />
              <Text font="title3" fontWeight="semibold" foregroundStyle={memoryColor(memory)}>
                {`${Math.round((memory.used / memory.total) * 100)}%`}
              </Text>
            </HStack>
          ) : null}
          {memory ? (
            <HStack>
              <Text foregroundStyle="secondaryLabel">{tr("已用 / 总量")}</Text>
              <Spacer />
              <Text foregroundStyle="secondaryLabel">{`${formatBytes(memory.used)} / ${formatBytes(memory.total)}`}</Text>
            </HStack>
          ) : null}
          {memory && memory.purgeable !== null ? (
            <HStack>
              <Text foregroundStyle="secondaryLabel">{tr("可清除")}</Text>
              <Spacer />
              <Text foregroundStyle="secondaryLabel">{formatBytes(memory.purgeable)}</Text>
            </HStack>
          ) : null}
          {latest && latest.processes.length > 0 ? (
            <HStack>
              <Text>{tr("进程数")}</Text>
              <Spacer />
              <Text foregroundStyle="secondaryLabel">{tr("{0} 个", latest.processes.length)}</Text>
            </HStack>
          ) : null}
          {running && !latest ? (
            <HStack spacing={10}>
              <ProgressView />
              <Text foregroundStyle="secondaryLabel">{tr("等第一次采样…")}</Text>
            </HStack>
          ) : null}
        </Section>


      {cpuMarks.length >= 2 ? (
        <Section header={<Text>{tr("CPU 曲线")}</Text>}>
          <Chart frame={{ height: 180 }} chartXAxis={{ gridLine: false, valueLabel: true }} chartYScale={{ from: 0, to: 100 }}>
            <LineChart marks={cpuMarks.map((mark) => ({ ...mark, foregroundStyle: "systemGreen" }))} />
          </Chart>
        </Section>
      ) : null}

      {latest && latest.processes.length > 0 ? (
        <Section
          header={<Text>{tr("吃 CPU 最多的 {0} 个", expanded ? latest.processes.length : Math.min(TOP_PROCESSES, latest.processes.length))}</Text>}
          footer={<Text foregroundStyle="tertiaryLabel">{tr("只看，不做结束进程之类的操作。")}</Text>}
        >
          {(expanded ? latest.processes : latest.processes.slice(0, TOP_PROCESSES)).map((process) => (
            <HStack key={process.pid}>
              <VStack alignment="leading" spacing={2}>
                <Text lineLimit={1}>{process.name}</Text>
                <Text font="caption" foregroundStyle="tertiaryLabel">{`pid ${process.pid}`}</Text>
              </VStack>
              <Spacer />
              <VStack alignment="trailing" spacing={2}>
                <Text font="subheadline" foregroundStyle={cpuColor(process.cpuPercent)}>
                  {process.cpuPercent === null ? "—" : `${process.cpuPercent}%`}
                </Text>
                <Text font="caption" foregroundStyle="secondaryLabel">
                  {process.memoryBytes === null ? "—" : formatBytes(process.memoryBytes)}
                </Text>
              </VStack>
            </HStack>
          ))}
          {latest.processes.length > TOP_PROCESSES ? (
            <Button title={expanded ? tr("收起") : tr("显示全部 {0} 项", latest.processes.length)}
              action={() => setExpanded(value => !value)} />
          ) : null}
        </Section>
      ) : null}
    </List>
  );
}
