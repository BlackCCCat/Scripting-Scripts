import { TracePanel } from "./TracePanel"
import { actionStyle } from "../../pages/appearance"
import { EVENT_KINDS } from "../../kit/notifications"
import { tr } from "../../core/i18n";
import {
  Button,
  Menu,
  HStack,
  Image,
  Spacer,
  Text,
  VStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import { describeError } from "../../core/debug"
import {
  deleteCrashReport,
  flushAndListCrashReports,
  observeDarwinNotifications,
  postDarwinNotification,
  readCrashReportContent,
  streamSyslog,
  type CrashReportEntry,
} from "../remote/logsNotify"
import type { DeviceSession, NotificationEvent } from "rsd-sdk"
import { formatClock, formatServiceBytes } from "./format"
import {
  BentoCard,
  CompactButton,
  DividerLine,
  INK,
  InputFieldSlot,
  MUTED,
  PageCanvas,
  PrimaryButton,
  SecondaryButton,
  SectionHeader,
  SegmentedPills,
  StatusPill,
  hapticError,
  hapticSuccess,
  toneColor,
} from "./design"

interface LogsNotifyViewProps {
  session: DeviceSession
}

type PanelMode = "trace" | "syslog" | "crash" | "notify"

interface ReceivedNotifyRow {
  id: number
  time: string
  command: string
  name: string
  state: string
}

const DEFAULT_OBSERVATIONS = [
  "com.apple.springboard.lockcomplete",
  "com.apple.mobile.lockdown.activation_state",
  "com.apple.language.changed",
]

export function LogsNotifyView({ session }: LogsNotifyViewProps) {
  const [panel, setPanel] = useState<PanelMode>("syslog")
  const [error, setError] = useState<string | null>(null)
  const mountedRef = useRef(true)

  // Syslog state
  const [syslogRunning, setSyslogRunning] = useState(false)
  const [syslogLines, setSyslogLines] = useState<string[]>([])
  const [syslogFilter, setSyslogFilter] = useState("")
  const syslogAbortRef = useRef<AbortController | null>(null)

  // Crash report state
  const [crashList, setCrashList] = useState<CrashReportEntry[]>([])
  const [crashBusy, setCrashBusy] = useState(false)

  // Notification proxy state
  const [showAllLines, setShowAllLines] = useState(false)
  const [notifyName, setNotifyName] = useState("com.apple.springboard.lockcomplete")
  const [notifyRunning, setNotifyRunning] = useState(false)
  const [notifyRows, setNotifyRows] = useState<ReceivedNotifyRow[]>([])
  const notifySeqRef = useRef(0)
  const notifyAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      syslogAbortRef.current?.abort()
      notifyAbortRef.current?.abort()
    }
  }, [session])

  const filteredSyslog = useMemo(() => {
    const q = syslogFilter.trim().toLowerCase()
    if (!q) return syslogLines
    return syslogLines.filter(line => line.toLowerCase().includes(q))
  }, [syslogLines, syslogFilter])

  async function startSyslog() {
    if (syslogAbortRef.current) return
    const controller = new AbortController()
    syslogAbortRef.current = controller
    setSyslogRunning(true)
    setError(null)
    try {
      await streamSyslog(session, {
        signal: controller.signal,
        onLine: line => {
          if (!mountedRef.current || controller.signal.aborted) return
          setSyslogLines(prev => [line, ...prev].slice(0, 200))
        },
      })
    } catch (err) {
      if (!controller.signal.aborted && mountedRef.current) {
        hapticError()
        setError(describeError(err))
      }
    } finally {
      if (syslogAbortRef.current === controller) {
        syslogAbortRef.current = null
        if (mountedRef.current) setSyslogRunning(false)
      }
    }
  }

  function stopSyslog() {
    syslogAbortRef.current?.abort()
    syslogAbortRef.current = null
    setSyslogRunning(false)
  }

  async function refreshCrashReports(flushFirst: boolean) {
    if (crashBusy) return
    setCrashBusy(true)
    setError(null)
    try {
      const list = await flushAndListCrashReports(session, flushFirst)
      if (!mountedRef.current) return
      setCrashList(list)
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setCrashBusy(false)
    }
  }

  async function openCrashReport(entry: CrashReportEntry) {
    if (entry.isDir) return
    setError(null)
    try {
      const content = await readCrashReportContent(session, entry.path)
      await QuickLook.previewText(content || tr("文件内容为空"))
    } catch (err) {
      hapticError()
      setError(describeError(err))
    }
  }

  async function removeCrashReport(entry: CrashReportEntry) {
    const ok = await Dialog.confirm({
      title: tr("删除崩溃日志"),
      message: tr("确认从设备移除 {0}？", entry.name),
      confirmLabel: tr("删除"),
      cancelLabel: tr("取消"),
    })
    if (!ok) return
    try {
      await deleteCrashReport(session, entry.path, entry.isDir)
      if (!mountedRef.current) return
      setCrashList(prev => prev.filter(item => item.path !== entry.path))
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    }
  }

  async function triggerNotification() {
    const name = notifyName.trim()
    if (!name || !await Dialog.confirm({
      title: tr("发送系统通知？"), message: name, confirmLabel: tr("发送"), cancelLabel: tr("取消"),
    }) || !mountedRef.current) return
    setError(null)
    try {
      await postDarwinNotification(session, name)
      hapticSuccess()
    } catch (err) {
      hapticError()
      setError(describeError(err))
    }
  }

  async function toggleObserveNotification() {
    if (notifyAbortRef.current) {
      notifyAbortRef.current.abort()
      notifyAbortRef.current = null
      setNotifyRunning(false)
      return
    }
    const controller = new AbortController()
    notifyAbortRef.current = controller
    setNotifyRunning(true)
    setError(null)
    const names = Array.from(new Set([notifyName.trim(), ...DEFAULT_OBSERVATIONS].filter(Boolean)))
    try {
      await observeDarwinNotifications(session, names, {
        signal: controller.signal,
        onEvent: (event: NotificationEvent) => {
          if (!mountedRef.current || controller.signal.aborted) return
          const id = ++notifySeqRef.current
          setNotifyRows(prev => [
            {
              id,
              time: formatClock(),
              command: event.command,
              name: event.name ?? "—",
              state: event.state !== null ? String(event.state) : "—",
            },
            ...prev,
          ].slice(0, 60))
        },
      })
    } catch (err) {
      if (!controller.signal.aborted && mountedRef.current) {
        hapticError()
        setError(describeError(err))
      }
    } finally {
      if (notifyAbortRef.current === controller) notifyAbortRef.current = null
      if (mountedRef.current) setNotifyRunning(false)
    }
  }

  return (
    <PageCanvas
      pageTitle={tr("日志与通知")}

    >
      <SegmentedPills<PanelMode> forceSegments
        options={[
          { label: tr("系统日志"), value: "trace" },
          { label: tr("文本日志"), value: "syslog" },
          { label: tr("崩溃"), value: "crash" },
          { label: tr("通知"), value: "notify" },
        ]}
        value={panel}
        onChanged={next => {
          setError(null)
          if (next === "trace") stopSyslog()
          setPanel(next)
        }}
      />

      {error ? (
        <BentoCard tone="red" spacing={6}>
          <Text font="footnote" foregroundStyle={toneColor("red")} textSelection>{error}</Text>
        </BentoCard>
      ) : null}

      {panel === "trace" ? <TracePanel session={session} onSyslog={() => {
        setPanel("syslog")
        void startSyslog()
      }} /> : null}

      {panel === "syslog" ? (
        <>
          <BentoCard spacing={10}>
            <HStack spacing={8}>
              <StatusPill text={syslogRunning ? tr("实时接收中") : tr("已停止")} tone={syslogRunning ? "green" : "neutral"} showDot />
              <Spacer />
              <Text font="caption" foregroundStyle={MUTED}>{tr("缓存 {0} 行", syslogLines.length)}</Text>
            </HStack>
            <InputFieldSlot label={tr("关键词筛选")} value={syslogFilter} onChanged={setSyslogFilter} placeholder={tr("进程名或关键词")} />
            <HStack spacing={10}>
              {syslogRunning ? (
                <PrimaryButton title={tr("停止采集")} systemImage="stop.fill" tone="red" action={stopSyslog} />
              ) : (
                <PrimaryButton title={tr("开始实时采集")} systemImage="play.fill" action={() => { void startSyslog() }} />
              )}
              <SecondaryButton
                title={tr("清空")}
                systemImage="trash"
                isDisabled={syslogLines.length === 0}
                action={() => setSyslogLines([])}
              />
            </HStack>
          </BentoCard>

          <BentoCard spacing={8}>
            <HStack>
              <SectionHeader title={tr("日志输出")} trailing={tr("{0} 条", filteredSyslog.length)} />
              {filteredSyslog.length > 0 ? (
                <CompactButton
                  title={tr("预览")}
                  systemImage="doc.text"
                  action={() => { void QuickLook.previewText(filteredSyslog.slice().reverse().join("\n")) }}
                />
              ) : null}
            </HStack>
            {filteredSyslog.length > 0 ? (
              (showAllLines ? filteredSyslog : filteredSyslog.slice(0, 60)).map((line, idx) => (
                <VStack key={`${idx}:${line.slice(0, 16)}`} spacing={4} alignment="leading">
                  {idx > 0 ? <DividerLine /> : null}
                  <Text font="caption" monospaced foregroundStyle={INK} textSelection>{line}</Text>
                </VStack>
              ))
            ) : (
              <Text font="footnote" foregroundStyle={MUTED}>{tr("点击“开始实时采集”监听系统日志。")}</Text>
            )}
            {filteredSyslog.length > 60 ? (
              <CompactButton title={showAllLines ? tr("收起") : tr("显示全部 {0} 项", filteredSyslog.length)}
                action={() => setShowAllLines(value => !value)} />
            ) : null}
          </BentoCard>
        </>
      ) : null}

      {panel === "crash" ? (
        <>
          <HStack spacing={10}>
            <PrimaryButton
              title={tr("Flush 并列出")}
              systemImage="arrow.clockwise"
              isBusy={crashBusy}
              action={() => { void refreshCrashReports(true) }}
            />
            <SecondaryButton
              title={tr("仅列出目录")}
              systemImage="folder"
              isDisabled={crashBusy}
              action={() => { void refreshCrashReports(false) }}
            />
          </HStack>
          <BentoCard spacing={0} contentPadding={12}>
            {crashList.length > 0 ? crashList.map((entry, idx) => (
              <VStack key={entry.path} spacing={0}>
                {idx > 0 ? <DividerLine /> : null}
                <HStack spacing={10} padding={{ vertical: 10 }}>
                  <Image systemName={entry.isDir ? "folder.fill" : "doc.text"} foregroundStyle={toneColor(entry.isDir ? "blue" : "orange")} />
                  <Button buttonStyle="plain" action={() => { void openCrashReport(entry) }}>
                    <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                      <Text font="footnote" fontWeight="medium" foregroundStyle={INK} lineLimit={1}>{entry.name}</Text>
                      <Text font="caption" foregroundStyle={MUTED}>{entry.isDir ? tr("目录") : formatServiceBytes(entry.size)}</Text>
                    </VStack>
                  </Button>
                  <CompactButton title={tr("删除")} tone="red" action={() => { void removeCrashReport(entry) }} />
                </HStack>
              </VStack>
            )) : (
              <Text font="footnote" foregroundStyle={MUTED} padding={{ vertical: 12 }}>
                {tr("点击上方按钮刷新设备崩溃报告（/CrashReports）。")}</Text>
            )}
          </BentoCard>
        </>
      ) : null}

      {panel === "notify" ? (
        <>
          <BentoCard spacing={10}>
            <InputFieldSlot
              label={tr("Darwin 通知名")}
              value={notifyName}
              onChanged={setNotifyName}
              placeholder="com.apple.springboard.lockcomplete"
              monospaced
            />
            <Menu title={tr("选择通知")} systemImage="bell" buttonStyle={actionStyle}>
              {EVENT_KINDS.map(event => (
                <Button key={event.name} title={event.label} action={() => setNotifyName(event.name)} />
              ))}
              <Button title={tr("激活状态")} action={() => setNotifyName("com.apple.mobile.lockdown.activation_state")} />
            </Menu>
            <HStack spacing={10}>
              <PrimaryButton
                title={notifyRunning ? tr("停止监听") : tr("监听通知")}
                systemImage={notifyRunning ? "stop.fill" : "bell.badge"}
                tone={notifyRunning ? "red" : undefined}
                action={() => { void toggleObserveNotification() }}
              />
              <SecondaryButton
                title={tr("发送 Post")}
                systemImage="paperplane"
                action={() => { void triggerNotification() }}
              />
            </HStack>
          </BentoCard>

          <BentoCard spacing={8}>
            <SectionHeader title={tr("收到的通知事件")} trailing={tr("{0} 条", notifyRows.length)} />
            {notifyRows.length > 0 ? notifyRows.map((row, idx) => (
              <VStack key={String(row.id)} alignment="leading" spacing={2}>
                {idx > 0 ? <DividerLine /> : null}
                <HStack>
                  <Text font="caption" fontWeight="semibold" foregroundStyle={toneColor("blue")}>{row.command}</Text>
                  <Spacer />
                  <Text font="caption" monospacedDigit foregroundStyle={MUTED}>{row.time}</Text>
                </HStack>
                <Text font="footnote" monospaced foregroundStyle={INK} textSelection>{row.name}</Text>
                {row.state !== "—" ? <Text font="caption" foregroundStyle={MUTED}>{`State: ${row.state}`}</Text> : null}
              </VStack>
            )) : (
              <Text font="footnote" foregroundStyle={MUTED}>{tr("开启监听后，锁屏/解锁设备或点击发送 Post 即可查看事件。")}</Text>
            )}
          </BentoCard>
        </>
      ) : null}
    </PageCanvas>
  )
}
