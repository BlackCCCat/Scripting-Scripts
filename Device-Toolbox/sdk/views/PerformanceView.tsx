import { tr, isEnglish } from "../../core/i18n";
import { withKeepAlive } from "../../utils/keepalive"
import {
  Chart,
  HStack,
  Image,
  LineChart,
  ProgressView,
  Spacer,
  Text,
  VStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import type { DeviceSession } from "rsd-sdk"
import { describeError } from "../../core/debug"
import { formatBytes } from "../remote/service"
import {
  memoryPercent,
  monitorSystem,
  type PerformanceSample,
} from "../remote/sysmon"
import {
  ACCENT,
  INK,
  MUTED,
  BentoCard,
  GaugeBar,
  MetricTile,
  PageCanvas,
  StatusPill,
  type AccentTone,
  barButton,
  toneColor,
} from "./design"

interface PerformanceViewProps {
  session: DeviceSession
}

interface PerformanceDashboardProps {
  samples: readonly PerformanceSample[]
  isRunning: boolean
  status: string
  error: string | null
}

const TREND_LENGTH = 30

function usePerformance(session: DeviceSession) {
  const [samples, setSamples] = useState<PerformanceSample[]>([])
  const [isRunning, setIsRunning] = useState(false)
  const [status, setStatus] = useState("")
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => () => {
    mountedRef.current = false
    abortRef.current?.abort()
  }, [])

  async function start() {
    if (!mountedRef.current || abortRef.current) return
    const controller = new AbortController()
    abortRef.current = controller
    setSamples([])
    setError(null)
    setIsRunning(true)
    setStatus(tr("正在连接性能服务…"))
    try {
      await withKeepAlive("sysmon", () => monitorSystem(session, {
        signal: controller.signal,
        onSample: next => {
          if (controller.signal.aborted || !mountedRef.current) return
          setSamples(previous => [...previous.slice(1 - TREND_LENGTH), next])
          setStatus("")
        },
        onStatus: message => {
          if (!controller.signal.aborted && mountedRef.current) setStatus(message)
        },
      }))
    } catch (sampleError) {
      if (!controller.signal.aborted && mountedRef.current) setError(performanceError(sampleError))
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null
        if (mountedRef.current) {
          setIsRunning(false)
          setStatus("")
        }
      }
    }
  }

  const stop = () => abortRef.current?.abort()
  return { samples, isRunning, status, error, start, stop }
}

function performanceError(error: unknown) {
  const message = describeError(error)
  return message.includes("dtservicehub")
    ? tr("设备未提供 Instruments 服务，请先开启开发者模式并挂载开发者磁盘镜像。")
    : message
}

export function PerformanceView({ session }: PerformanceViewProps) {
  const { start, stop, ...dashboard } = usePerformance(session)
  const { isRunning } = dashboard
  return (
    <PageCanvas
      pageTitle={tr("实时性能")}
      trailingAction={barButton(isRunning ? tr("停止") : tr("开始"), isRunning ? "stop.fill" : "play.fill", isRunning ? stop : start)}
    >
      <PerformanceDashboard {...dashboard} />
    </PageCanvas>
  )
}

interface SampleStatusProps extends Omit<PerformanceDashboardProps, "samples"> {
  sample: PerformanceSample | null
}

function sampleStatus({ sample, isRunning, error }: SampleStatusProps) {
  if (error) return sample ? tr("采样中断") : tr("启动失败")
  if (isRunning) return sample ? tr("采样中") : tr("准备中")
  return sample ? tr("已暂停") : tr("未采样")
}

function sampleDetail({ sample, isRunning, error, status }: SampleStatusProps) {
  if (!sample) {
    if (error) return tr("点右上角的播放按钮重试")
    return isRunning ? status || tr("等待首次采样…") : tr("点右上角的播放按钮开始采样")
  }
  const time = new Date(sample.at)
  const timestamp = Number.isFinite(sample.at) && Number.isFinite(time.getTime())
    ? time.toLocaleTimeString((isEnglish() ? "en-US" : "zh-CN"), { hour12: false })
    : "—"
  return isRunning && !error ? `${status || tr("每秒一次")} · ${timestamp}` : tr("最后采样 {0}", timestamp)
}

function SampleStatus(props: SampleStatusProps) {
  const { sample, isRunning, error } = props
  const tone = error ? "red" : isRunning && sample ? "green" : "neutral"
  return (
    <HStack spacing={8} frame={{ maxWidth: "infinity" }} padding={{ horizontal: 3 }}>
      <StatusPill text={sampleStatus(props)} tone={tone} showDot />
      <Spacer />
      {isRunning && !sample && !error ? <ProgressView controlSize="small" tint={ACCENT} /> : null}
      <Text font="footnote" foregroundStyle={MUTED} monospacedDigit multilineTextAlignment="trailing">
        {sampleDetail(props)}
      </Text>
    </HStack>
  )
}

function SampleError({ message }: { message: string }) {
  return (
    <BentoCard>
      <HStack alignment="top" spacing={9}>
        <Image systemName="exclamationmark.triangle" font={15} foregroundStyle={toneColor("red")} />
        <Text font="footnote" foregroundStyle={INK} textSelection>{message}</Text>
      </HStack>
    </BentoCard>
  )
}

type Metric = "cpu" | "memory"

function getTrend(samples: readonly PerformanceSample[], metric: Metric) {
  const values: number[] = []
  const scope = samples[samples.length - 1]?.cpuScope
  for (let index = samples.length - 1; index >= 0 && values.length < TREND_LENGTH; index--) {
    const sample = samples[index]
    if (metric === "cpu" && sample.cpuScope !== scope) break
    const value = metric === "cpu" ? sample.cpuPercent : memoryPercent(sample.memory)
    if (value == null || !Number.isFinite(value) || value < 0) break
    values.push(value)
  }
  return values.reverse()
}

function TrendChart({ values, tone }: { values: number[]; tone: AccentTone }) {
  if (!values.length) return null
  if (values.length === 1) return <GaugeBar percent={values[0]} tone={tone} />
  return (
    <Chart
      frame={{ maxWidth: "infinity", minHeight: 78, maxHeight: 78 }}
      chartXAxis="hidden"
      chartYAxis="visible"
      chartLegend="hidden"
      chartYScale={{ from: 0, to: Math.max(100, ...values) }}
    >
      <LineChart
        marks={values.map((value, index) => ({
          label: String(index + 1),
          value,
          foregroundStyle: toneColor(tone),
          lineStyle: { lineWidth: 2.5, lineJoin: "round" },
        }))}
      />
    </Chart>
  )
}

function LoadCard({ metric, samples }: { metric: Metric; samples: readonly PerformanceSample[] }) {
  const isCpu = metric === "cpu"
  const sample = samples[samples.length - 1]
  const values = getTrend(samples, metric)
  const percent = values[values.length - 1] ?? null
  const tone = isCpu ? loadTone(percent, 80, 90, "blue") : loadTone(percent, 85, 95, "teal")
  const detail = isCpu ? cpuSubtitle(sample, percent) : memorySubtitle(sample?.memory)

  return (
    <BentoCard contentPadding={18} spacing={12}>
      <HStack spacing={7} frame={{ maxWidth: "infinity" }}>
        <Image systemName={isCpu ? "cpu" : "memorychip"} font={16} foregroundStyle={toneColor(tone)} />
        <Text font="subheadline" fontWeight="semibold" foregroundStyle={INK}>{isCpu ? tr("CPU 负载") : tr("内存占用")}</Text>
        <Spacer />
        {values.length > 1 ? <Text font="caption" foregroundStyle={MUTED}>{tr("最近 {0} 次", values.length)}</Text> : null}
      </HStack>
      <HStack alignment="firstTextBaseline" spacing={8} frame={{ maxWidth: "infinity" }}>
        <Text
          font={36} fontWeight="semibold" monospacedDigit lineLimit={1} minScaleFactor={0.68}
          foregroundStyle={tone === "red" || tone === "orange" ? toneColor(tone) : INK}
        >
          {percent === null ? "—" : `${percent.toFixed(isCpu ? 1 : 0)}%`}
        </Text>
        <Spacer />
        {sample ? (
          <Text font="footnote" foregroundStyle={MUTED} monospacedDigit multilineTextAlignment="trailing">
            {detail}
          </Text>
        ) : null}
      </HStack>
      <TrendChart values={values} tone={tone} />
    </BentoCard>
  )
}

function PerformanceDashboard({
  samples, isRunning, status, error,
}: PerformanceDashboardProps) {
  const sample = samples[samples.length - 1] ?? null
  const memory = sample?.memory
  return (
    <VStack alignment="leading" spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <SampleStatus sample={sample} isRunning={isRunning} status={status} error={error} />
      {error ? <SampleError message={error} /> : null}
      {sample ? (
        <>
          <LoadCard metric="cpu" samples={samples} />
          <LoadCard metric="memory" samples={samples} />
        </>
      ) : (
        <HStack spacing={12} frame={{ maxWidth: "infinity" }}>
          <MetricTile label={tr("CPU 负载")} value="—" systemName="cpu" tone="blue" />
          <MetricTile label={tr("内存占用")} value="—" systemName="memorychip" tone="teal" />
        </HStack>
      )}
      {memory && (isByteCount(memory.free) || isByteCount(memory.purgeable)) ? (
        <HStack spacing={12} frame={{ maxWidth: "infinity" }}>
          <MetricTile label={tr("空闲内存")} value={memoryText(memory.free)} systemName="memorychip" tone="blue" />
          <MetricTile
            label={tr("可回收内存")} value={memoryText(memory.purgeable)} systemName="arrow.3.trianglepath" tone="teal"
          />
        </HStack>
      ) : null}
      {!sample && !error ? (
        <Text font="footnote" foregroundStyle={MUTED} padding={{ horizontal: 3 }}>
          {tr("每秒采样一次，离开此页后首页仍会更新。请先开启开发者模式并挂载开发者磁盘镜像，设备重启后需重新挂载。")}</Text>
      ) : null}
    </VStack>
  )
}

function loadTone(percent: number | null, warn: number, crit: number, base: AccentTone): AccentTone {
  if (percent === null) return "neutral"
  if (percent >= crit) return "red"
  if (percent >= warn) return "orange"
  return base
}

function cpuSubtitle(sample: PerformanceSample | undefined, percent: number | null) {
  if (percent === null) return tr("设备未提供负载")
  return sample?.cpuScope === "cores" ? tr("多核合计") : tr("整机归一化")
}

function isByteCount(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
}

function memoryText(value: number | null) {
  return isByteCount(value) ? formatBytes(value) : "—"
}

function memorySubtitle(memory?: PerformanceSample["memory"]) {
  if (!memory) return tr("设备未提供内存数据")
  if (isByteCount(memory.used) && isByteCount(memory.total) && memory.total > 0) {
    return `${formatBytes(memory.used)} / ${formatBytes(memory.total)}`
  }
  if (isByteCount(memory.used)) return tr("已用 {0}", formatBytes(memory.used))
  if (isByteCount(memory.total) && memory.total > 0) return tr("总量 {0}", formatBytes(memory.total))
  return tr("设备未提供用量")
}
