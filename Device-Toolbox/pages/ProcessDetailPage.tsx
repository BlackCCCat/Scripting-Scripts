import {
  Button, Chart, HStack, LineChart, List, Section, Spacer, Text, VStack, useEffect, useRef, useState,
} from "scripting"
import type { DeviceSession } from "rsd-sdk"
import { describeError } from "../core/debug"
import { displayLocale, tr } from "../core/i18n"
import { deviceHub } from "../kit/hub"
import { initialTrend, updateTrend, type ProcessTrend } from "../kit/processTrend"
import type { ProcessSample } from "../kit/processes"
import { formatBytes } from "../kit/services"
import { endUserProcess, userProcessId } from "../sdk/remote/processControl"
import { monitorProcesses } from "../sdk/remote/sysmon"
import { sessionOwner } from "../sdk/session"
import { useProcessIcons } from "../sdk/views/useProcessIcons"
import { pageSurface, primaryActionStyle } from "./appearance"

type Props = { session: DeviceSession; target: ProcessSample }

function ProcessChart({ trend, metric }: { trend: ProcessTrend; metric: "cpu" | "memory" }) {
  const cpu = metric === "cpu"
  const { latest, rows } = trend
  const title = cpu ? tr("CPU 占用") : latest.resident ? tr("常驻内存") : tr("内存占用")
  const value = cpu ? latest.cpuPercent : latest.memoryBytes
  const unit = cpu ? "%" : "MB"
  const marks = rows.flatMap(row => {
    const amount = cpu ? row.cpu : row.bytes
    if (amount == null || !Number.isFinite(amount) || amount < 0) return []
    return [{
      label: new Date(row.at),
      value: cpu ? amount : amount / 1_000_000,
      foregroundStyle: cpu ? "systemBlue" as const : "systemTeal" as const,
    }]
  })
  return (
    <Section>
      <VStack alignment="leading" spacing={12} padding={{ vertical: 6 }}>
        <HStack>
          <Text font="headline">{title}</Text>
          <Spacer />
          <Text font="headline" monospacedDigit>
            {value == null ? "—" : cpu ? `${value}%` : formatBytes(value)}
          </Text>
        </HStack>
        {marks.length > 1 ? (
          <Chart frame={{ height: 150 }} chartXAxis={{ gridLine: false, valueLabel: true }}
            chartYScale={{ from: 0, to: Math.max(cpu ? 100 : 1, ...marks.map(mark => mark.value)) }}>
            <LineChart marks={marks} />
          </Chart>
        ) : (
          <Text font="subheadline" foregroundStyle="secondaryLabel">
            {trend.ended || rows.length > 2 ? tr("有效采样不足") : tr("等待采样")}
          </Text>
        )}
        <Text font="caption" foregroundStyle="secondaryLabel">{tr("最近 {0} 次", marks.length)} · {unit}</Text>
      </VStack>
    </Section>
  )
}

function EndProcess({ session, target, active }: Props & { active: () => boolean }) {
  const [id, setId] = useState<string | undefined>(undefined)
  const [state, setState] = useState<"ready" | "busy" | "sent">("ready")
  const [error, setError] = useState("")
  const mounted = useRef(false)
  const pending = useRef(false)
  useEffect(() => {
    mounted.current = true
    let cancelled = false
    void userProcessId(session, target).then(value => {
      if (!cancelled) setId(value)
    }).catch(() => { /* Unverified processes are view-only. */ })
    return () => {
      mounted.current = false
      cancelled = true
    }
  }, [session, target])

  const current = () => mounted.current && active() && deviceHub.current === sessionOwner(session)
  async function confirmEnd() {
    if (!id || !current() || pending.current || state !== "ready") return
    pending.current = true
    setError("")
    try {
      const confirmed = await Dialog.confirm({
        title: tr("结束进程"),
        message: tr("确认结束 {0}（PID {1}）？未保存的数据可能丢失。", target.appName || target.name, target.pid),
        cancelLabel: tr("取消"), confirmLabel: tr("结束"),
      })
      if (!confirmed || !current()) return
      setState("busy")
      await endUserProcess(session, target, id, current)
      if (current()) setState("sent")
    } catch (failure) {
      if (current()) {
        setState("ready")
        setError(describeError(failure))
      }
    } finally {
      pending.current = false
    }
  }

  if (!id) return null
  return (
    <VStack spacing={6} frame={{ maxWidth: "infinity" }} padding={{ vertical: 10, horizontal: 20 }}
      background="systemGroupedBackground">
      {state === "sent" ? <Text>{tr("已发送结束请求，等待进程退出。")}</Text> : (
        <Button role="destructive" buttonStyle={primaryActionStyle} tint="systemRed" controlSize="large"
          disabled={state === "busy"} action={() => void confirmEnd()}>
          <Text frame={{ minWidth: 160 }}>{tr("结束进程")}</Text>
        </Button>
      )}
      <Text font="footnote" multilineTextAlignment="center" foregroundStyle={error ? "systemRed" : "secondaryLabel"}>
        {error || id}
      </Text>
    </VStack>
  )
}

export function ProcessDetailPage({ session, target }: Props) {
  const [trend, setTrend] = useState(() => initialTrend(target))
  const [error, setError] = useState("")
  const live = useRef(false)
  const iconFor = useProcessIcons(session, [target])

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let current = initialTrend(target)
    void monitorProcesses(session, {
      signal,
      onSample(sample, history) {
        if (signal.aborted) return
        const next = updateTrend(current, sample)
        if (next === current) return
        current = next
        // The first callback can replay a cached table, even on a paused parent.
        live.current = sample !== history.latest && !next.ended && !next.missing
        setTrend(next)
        if (next.ended) controller.abort()
      },
    }).catch(reason => {
      if (signal.aborted) return
      live.current = false
      setError(describeError(reason))
    })
    return () => {
      live.current = false
      controller.abort()
    }
  }, [session, target])

  const last = trend.rows.at(-1)
  const status = error ? tr("采样中断") : trend.ended ? tr("进程已退出或已更换")
    : trend.missing || !live.current ? tr("等待采样") : tr("采样中")
  return (
    <List {...pageSurface()} listStyle="insetGroup" navigationTitle={tr("进程详情")} navigationBarTitleDisplayMode="inline"
      safeAreaInset={live.current && target.isApplication ? {
        bottom: {
          alignment: "center", spacing: 0,
          content: <EndProcess session={session} target={target} active={() => live.current} />,
        },
      } : undefined}>
      <Section footer={error ? <Text foregroundStyle="systemRed">{error}</Text> : undefined}>
        <HStack spacing={10}>
          {iconFor(target)}
          <VStack alignment="leading" spacing={3}>
            <Text font="headline">{target.appName || target.name}</Text>
            <Text font="caption" foregroundStyle="secondaryLabel">PID {target.pid} · {target.name}</Text>
          </VStack>
          <Spacer />
          <Text font="caption" foregroundStyle={live.current ? "systemGreen" : "secondaryLabel"}>{status}</Text>
        </HStack>
        {last ? <Text font="footnote" foregroundStyle="secondaryLabel">
          {tr("最后采样 {0}", new Date(last.at).toLocaleTimeString(displayLocale(), { hour12: false }))}
        </Text> : null}
      </Section>
      <ProcessChart trend={trend} metric="cpu" />
      <ProcessChart trend={trend} metric="memory" />
    </List>
  )
}
