import { HStack, Picker, Spacer, Text, VStack, useEffect, useMemo, useRef, useState } from "scripting"
import type { DeviceSession } from "rsd-sdk"
import { describeError } from "../../core/debug"
import { displayLocale, tr } from "../../core/i18n"
import { formatBytes } from "../../kit/services"
import { collectArchive, hasTrace, streamTrace, type TraceRow } from "../remote/osTrace"
import { BentoCard, CompactButton, DividerLine, InputFieldSlot, MUTED, PrimaryButton, SecondaryButton, SegmentedPills, StatusPill } from "./design"

type Mode = "live" | "history"
type Job = "read" | "archive" | "export"
const levels = {
  Error: "错误", Fault: "故障", Notice: "通告", Info: "信息", Debug: "调试", User: "用户",
} as const

function levelText(value: string) {
  return Object.hasOwn(levels, value) ? tr(levels[value as keyof typeof levels]) : value
}

const cap = 500

async function archive(session: DeviceSession, signal: AbortSignal, minutes: number, progress: (s: string) => void) {
  const dir = await DocumentPicker.pickDirectory()
  if (!dir || signal.aborted) return
  const name = `System-${Date.now()}.logarchive.tar`
  const temp = FileManager.temporaryDirectory + "/" + name
  try {
    const size = await collectArchive(session, signal, minutes, async bytes => {
      const data = Data.fromUint8Array(bytes)
      if (!data) throw new Error(tr("无法写入日志数据。"))
      await FileManager.appendData(temp, data)
    }, n => progress(tr("正在接收归档 · {0}", formatBytes(n))))
    if (signal.aborted) return
    await FileManager.copyFile(temp, dir + "/" + name)
    progress(tr("已保存 {0} · {1}", name, formatBytes(size)))
  } finally {
    await FileManager.remove(temp).catch(() => undefined)
  }
}

function LogItem({ row }: { row: TraceRow }) {
  const date = new Date(row.at)
  const label = [row.subsystem, row.category].filter(Boolean).join(" / ")
  return (
    <VStack alignment="leading" spacing={5}>
      <HStack spacing={6}>
        <StatusPill text={levelText(row.level)} tone={row.level === "Fault" ? "red" : row.level === "Error" ? "orange" : "neutral"} />
        <Text font="footnote" fontWeight="semibold" lineLimit={1}>{row.process} · {row.pid}</Text>
        <Spacer />
        <Text font="caption2" monospacedDigit foregroundStyle={MUTED}>
          {date.toLocaleTimeString(displayLocale(), { hour12: false }) + "." + String(date.getMilliseconds()).padStart(3, "0")}
        </Text>
      </HStack>
      {label || row.image ? <Text font="caption" foregroundStyle={MUTED} textSelection>{label || row.image}</Text> : null}
      <Text font="footnote" textSelection>{row.message || "—"}</Text>
    </VStack>
  )
}

export function TracePanel({ session, onSyslog }: { session: DeviceSession; onSyslog?: () => void }) {
  const [mode, setMode] = useState<Mode>("live")
  const [minutes, setMinutes] = useState(5)
  const [rows, setRows] = useState<TraceRow[]>([])
  const [limit, setLimit] = useState(25)
  const [level, setLevel] = useState("")
  const [query, setQuery] = useState("")
  const [job, setJob] = useState<Job | null>(null)
  const [note, setNote] = useState("")
  const [error, setError] = useState("")
  const task = useRef<AbortController | null>(null)
  useEffect(() => () => {
    task.current?.abort()
    task.current = null
  }, [session])
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return rows.filter(row => (!level || level === row.level) && (!q ||
      [row.process, row.pid, row.message, row.image, row.subsystem, row.category].join(" ").toLowerCase().includes(q)))
  }, [rows, level, query])

  async function start(kind: Job) {
    if (task.current) return
    const controller = new AbortController()
    const { signal } = controller
    task.current = controller
    const current = () => task.current === controller
    setJob(kind)
    setError("")
    setNote("")
    try {
      if (kind === "archive") {
        await archive(session, signal, minutes, s => { if (current() && !signal.aborted) setNote(s) })
      } else if (kind === "export") {
        const data = Data.fromUint8Array(new TextEncoder().encode(JSON.stringify(filtered, null, 2)))
        if (!data) throw new Error(tr("无法写入日志数据。"))
        await DocumentPicker.exportFiles({ files: [{ data, name: `Trace-${Date.now()}.json` }] })
      } else {
        setRows([])
        setLimit(25)
        const batch: TraceRow[] = []
        let count = 0
        function flush() {
          if (!batch.length || !current()) return
          const pending = batch.splice(0).reverse()
          setRows(prev => pending.concat(prev).slice(0, cap))
        }
        const timer = setInterval(flush, 500)
        let timeout: ReturnType<typeof setTimeout> | undefined
        let finished = false
        try {
          await streamTrace(session, signal, row => {
            // Cap pending memory even if the host is busy with another view.
            if (batch.length >= cap) batch.splice(0, 100)
            batch.push(row)
            count++
          }, mode === "history" ? minutes : 0, () => {
            if (mode === "history" && !signal.aborted) timeout = setTimeout(() => {
              finished = true
              controller.abort()
            }, 5000)
          })
        } finally {
          clearInterval(timer)
          if (timeout !== undefined) clearTimeout(timeout)
          flush()
          if (current() && finished) setNote(count
            ? tr("设备返回了 {0} 条近期记录，缓冲区可能不完整。", count)
            : tr("设备没有返回该时段的缓冲记录，可尝试导出系统归档。"))
        }
      }
    } catch (e) {
      if (current() && !signal.aborted) setError(e instanceof Error && e.name === "Error" ? e.message : describeError(e))
    } finally {
      if (current()) {
        if (kind === "archive" && signal.aborted) setNote(tr("已取消归档。"))
        task.current = null
        setJob(null)
      }
    }
  }

  const textLogs = onSyslog && session.handshake.services.has("com.apple.syslog_relay.shim.remote")
    ? <SecondaryButton title={tr("切换到 Syslog 并采集文本日志")} systemImage="text.alignleft" action={onSyslog} /> : null
  if (!hasTrace(session)) return (
    <BentoCard>
      <Text foregroundStyle={MUTED}>{tr("当前隧道没有提供系统日志服务。")}</Text>
      {textLogs}
    </BentoCard>
  )
  return (
    <>
      <BentoCard spacing={12}>
        <SegmentedPills<Mode> value={mode} onChanged={v => {
          setMode(v); setRows([]); setError(""); setNote("")
        }} isDisabled={!!job} options={[{ label: tr("实时"), value: "live" }, { label: tr("历史"), value: "history" }]} />
        {mode === "history" ? <>
          <Picker title={tr("时间范围")} value={minutes} pickerStyle="menu" disabled={!!job}
            onChanged={(n: number) => { setMinutes(n); setRows([]); setNote(""); setError("") }}>
            {[1, 5, 15, 60].map(n => <Text key={n} tag={n}>{tr("近 {0} 分钟", n)}</Text>)}
          </Picker>
          <Text font="footnote" foregroundStyle={MUTED}>{tr("近期预览仅显示系统缓冲区返回的记录。原始归档另存为 TAR，在 Mac 解包后用「控制台」打开 .logarchive。")}</Text>
        </> : null}
        {job === "read" || job === "archive"
          ? <PrimaryButton title={tr("停止采集")} systemImage="stop.fill" tone="red" action={() => task.current?.abort()} />
          : <PrimaryButton title={mode === "live" ? tr("开始实时采集") : tr("预览近期记录")} systemImage={mode === "live" ? "play.fill" : "clock"}
              isDisabled={!!job} action={() => void start("read")} />}
        {mode === "history" && !job ? <SecondaryButton title={tr("导出系统归档")} systemImage="square.and.arrow.up"
          action={() => void start("archive")} /> : null}
        <Text font="caption" foregroundStyle={MUTED}>{tr("保留最近 500 条供筛选，不自动保存。导出文件可能包含隐私，请谨慎分享。")}</Text>
        {note ? <Text font="footnote" foregroundStyle={MUTED}>{note}</Text> : null}
        {error ? <Text font="footnote" foregroundStyle="systemRed" textSelection>{error}</Text> : null}
        {mode === "live" && error && !job && !rows.length ? textLogs : null}
      </BentoCard>
      <BentoCard spacing={12}>
        <InputFieldSlot label={tr("关键词筛选")} value={query} onChanged={setQuery} placeholder={tr("进程、PID、子系统、类别或内容")} />
        <HStack>
          <Picker title={tr("日志级别")} pickerStyle="menu" value={level} onChanged={setLevel}>
            <Text tag="">{tr("全部级别")}</Text>
            {Object.keys(levels).map(v => <Text key={v} tag={v}>{levelText(v)}</Text>)}
          </Picker>
          <Spacer />
          <Text font="caption" monospacedDigit foregroundStyle={MUTED}>{tr("匹配 {0} / {1}", filtered.length, rows.length)}</Text>
        </HStack>
        <HStack>
          <CompactButton title={tr("导出筛选结果")} systemImage="square.and.arrow.up" isDisabled={!!job || !filtered.length} action={() => void start("export")} />
          <CompactButton title={tr("清空")} systemImage="trash" isDisabled={!!job || !rows.length} action={() => { setRows([]); setNote("") }} />
        </HStack>
        {filtered.slice(0, limit).map((row, i) => <VStack key={i} spacing={10}><DividerLine /><LogItem row={row} /></VStack>)}
        {filtered.length > limit && !job ? <SecondaryButton title={tr("显示更多")} action={() => setLimit(n => n + 25)} /> : null}
      </BentoCard>
    </>
  )
}
