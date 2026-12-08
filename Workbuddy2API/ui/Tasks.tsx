import { Button, DisclosureGroup, Divider, HStack, Image, Label, List, Rectangle, Section, Text, VStack, useEffect, useRef, useState } from "scripting"
import { currentLanguage, localizeMessage, t } from "../local/localization"
import { useLanguage } from "./useLanguage"
import { accounts, type Account } from "../local/store"
import { listTasks, refreshBalance, type GrowthTask } from "../local/upstream"
import { canAutoProcessTask, processTask, runTaskBatch, showInTodayTasks, type TaskRunEntry } from "../local/tasks"
import { barFill, Busy, Failure, glass, hideTopSeparator, Hint, Metric, PageBackdrop, pageMargins, Panel, primaryButton, SymbolTile } from "./Shared"
import { AccountTaskDashboard } from "./TaskDashboard"

type Row = GrowthTask & { uid: string; canWrite: boolean }
type RunLine = TaskRunEntry & { nickname: string }
type CreditChange = { uid: string; nickname: string; before: number; after: number }
const formatCredit = (value: number) => value.toLocaleString("zh-CN", { maximumFractionDigits: 2 })

export function TasksPage({ revision }: { revision: number }) {
  useLanguage()
  const [rows, setRows] = useState<Row[]>([])
  const [extrasRevision, setExtrasRevision] = useState(0)
  const [scanNotes, setScanNotes] = useState<Record<string, string>>({})
  const [expandedAccounts, setExpandedAccounts] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [runEntries, setRunEntries] = useState<RunLine[]>([])
  const [creditChanges, setCreditChanges] = useState<CreditChange[]>([])
  const [hasRun, setHasRun] = useState(false)
  const [day, setDay] = useState(new Date().toDateString())
  const [activeSince, setActiveSince] = useState<number | null>(null)
  const running = useRef(false)
  const automatic = (row: Row) => canAutoProcessTask(row, row.canWrite)
  useEffect(() => { const timer = setInterval(() => setDay(new Date().toDateString()), 60_000); return () => clearInterval(timer) }, [])
  useEffect(() => { setRows([]); void scan() }, [revision, day])
  async function loadRows(): Promise<{ rows: Row[]; failures: string[]; notes: Record<string, string> }> {
    const next: Row[] = [], failures: string[] = []
    const notes: Record<string, string> = {}
    for (const account of accounts()) {
      if (account.enterpriseId) { notes[account.uid] = "企业账号没有个人成长任务"; continue }
      try {
        const warnings: string[] = []
        const tasks = await listTasks(account.uid, message => warnings.push(message))
        next.push(...tasks.map(task => ({ ...task, uid: account.uid, canWrite: account.site === "cn" })))
        if (warnings.length) notes[account.uid] = warnings.join("；")
        else if (!tasks.length) notes[account.uid] = "上游未下发成长任务"
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause)
        notes[account.uid] = `任务读取失败：${message}`
        failures.push(`${account.nickname}: ${message}`)
      }
    }
    setRows(next); setScanNotes(notes)
    return { rows: next, failures, notes }
  }
  async function scan() {
    if (busy || running.current) return
    setBusy(true); setError("")
    try { setError((await loadRows()).failures.join("\n")); setExtrasRevision(value => value + 1) }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }
  async function runAll() {
    if (busy || running.current) return
    running.current = true
    setBusy(true); setActiveSince(Date.now()); setError(""); setRunEntries([]); setCreditChanges([]); setHasRun(true)
    const entries: RunLine[] = []
    const push = (entry: TaskRunEntry) => {
      const nickname = accounts().find(item => item.uid === entry.uid)?.nickname ?? entry.uid
      entries.push({ ...entry, nickname })
      setRunEntries([...entries])
    }
    try {
      const snapshot = await loadRows()
      for (const account of accounts()) {
        const own = snapshot.rows.filter(row => row.uid === account.uid)
        if (account.enterpriseId || !own.length) {
          const message = snapshot.notes[account.uid] ?? "上游没有下发成长任务"
          push({ uid: account.uid, code: "", title: "账号任务", status: message.startsWith("任务读取失败") ? "failed" : "skipped", message })
          continue
        }
        const hasActions = account.site === "cn" && own.some(task => !task.miniprogram || canAutoProcessTask(task, true))
        let before: number | undefined
        if (hasActions) {
          try { before = (await refreshBalance(account.uid)).credits }
          catch { /* Task execution can continue when the initial balance is unavailable. */ }
        }
        try { await runTaskBatch(account.uid, own, push) }
        catch (cause) {
          push({ uid: account.uid, code: "", title: "账号任务", status: "failed", message: cause instanceof Error ? cause.message : String(cause) })
        }
        if (hasActions) {
          try {
            const after = (await refreshBalance(account.uid)).credits
            if (before != null && before >= 0 && after != null && after >= 0)
              setCreditChanges(current => [...current, { uid: account.uid, nickname: account.nickname, before, after }])
          } catch (cause) { push({ uid: account.uid, code: "", title: "余额刷新", status: "failed", message: cause instanceof Error ? cause.message : String(cause) }) }
        }
      }
      const refreshed = await loadRows()
      setError(refreshed.failures.join("\n"))
      setExtrasRevision(value => value + 1)
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { running.current = false; setBusy(false); setActiveSince(null) }
  }
  const visibleRows = rows.filter(row => showInTodayTasks(row, day))
  const pending = visibleRows.filter(row => !row.claimed)
  const runnable = pending.filter(automatic)
  const doneCount = runEntries.filter(entry => entry.status === "done").length
  const pendingCount = runEntries.filter(entry => entry.status === "pending").length
  const failedCount = runEntries.filter(entry => entry.status === "failed").length
  const skipped = runEntries.filter(entry => entry.status === "skipped")
  const accountStates = accounts().map(account => {
    const ownAll = rows.filter(row => row.uid === account.uid)
    const own = ownAll.filter(row => showInTodayTasks(row, day))
    const pendingOwn = own.filter(row => !row.claimed)
    const selectableOwn = pendingOwn.filter(automatic)
    const claimableCount = selectableOwn.filter(row => row.claimable).length
    const parts = [
      account.site === "cn" ? t("国内版") : t("国际版"), t`${ownAll.length} 项`, t`${pendingOwn.length} 项未领取`,
      ...(claimableCount ? [t`${claimableCount} 项可领奖`] : []),
      ...(account.site !== "cn" && pendingOwn.length ? [t("国际区仅查看")] : []),
    ]
    return { account, tasks: ownAll, summary: parts.join(" · "), note: scanNotes[account.uid] }
  })
  return <List navigationTitle={t("任务")} navigationBarTitleDisplayMode="large" background={<PageBackdrop />}
    listStyle="insetGroup" scrollContentBackground="hidden" contentMargins={pageMargins}
    safeAreaInset={{ bottom: { spacing: 0, content: <HStack padding={{ horizontal: 18, top: 4, bottom: 12 }}>
      <Button buttonStyle={glass ? "glassProminent" : primaryButton} tint={barFill} controlSize="large"
        disabled={busy} action={() => void runAll()}>
        <Label title={activeSince ? t("正在执行…") : t("一键执行任务")} systemImage="play.fill" frame={{ maxWidth: "infinity" }} />
      </Button>
    </HStack> } }}
    toolbar={{ topBarTrailing: <Button title={t("刷新")} systemImage="arrow.clockwise" disabled={busy} action={() => void scan()} /> }}>
    <Section>
      <VStack listRowInsets={0} listRowSeparator="hidden" listRowBackground={<Rectangle fill="clear" />}>
        <Panel hero>
          <HStack alignment="top" spacing={10}>
            <Metric label={t("未领取")} value={String(pending.length)} valueFirst />
            <Divider frame={{ height: 38 }} />
            <Metric label={t("可执行")} value={String(runnable.length)} valueFirst />
            <Divider frame={{ height: 38 }} />
            <Metric label={t("可领奖")} value={String(runnable.filter(task => task.claimable).length)} valueFirst />
          </HStack>
          <Divider />
          <Hint>{t("首只 Buddy 会同意领养协议。任务对话会调用模型，可能消耗额度。")}</Hint>
          {activeSince !== null && <Hint>{t`开始于 ${new Date(activeSince).toLocaleTimeString(currentLanguage())}`}</Hint>}
          {busy && <Busy text={activeSince ? t("正在执行任务…") : t("正在读取任务…")} />}
          {!!error && <Failure error={error} />}
        </Panel>
      </VStack>
    </Section>
    {hasRun && <Section title={t("本轮结果")}>
      <Hint>{t`${doneCount} 项已处理 · ${pendingCount} 项待上游确认 · ${failedCount} 项失败 · ${skipped.length} 项跳过`}</Hint>
      {creditChanges.map(item => <Hint key={item.uid}>{t`${item.nickname} · 积分 ${formatCredit(item.before)} → ${formatCredit(item.after)}（执行期间净变化 ${item.after > item.before ? "+" : ""}${formatCredit(item.after - item.before)}）`}</Hint>)}
      {!busy && !runEntries.length && !error && <Hint>{t("本轮没有待执行的任务。")}</Hint>}
      {runEntries.filter(entry => entry.status !== "skipped").map((entry, index) => <HStack key={`${entry.uid}:${entry.code}:${index}`} spacing={8}>
        <Image systemName={entry.status === "done" ? "checkmark.circle.fill" : entry.status === "failed" ? "xmark.circle.fill" : "clock.fill"}
          foregroundStyle={entry.status === "done" ? "systemGreen" : entry.status === "failed" ? "systemRed" : "systemOrange"} />
        <VStack alignment="leading" spacing={2}><Text>{`${entry.nickname} · ${localizeMessage(entry.title)}`}</Text><Hint>{localizeMessage(entry.message)}</Hint></VStack>
      </HStack>)}
      {!!skipped.length && <DisclosureGroup title={t`已跳过 · ${skipped.length} 项`}>
        {skipped.map((entry, index) => <VStack key={`${entry.uid}:${entry.code}:${index}`} alignment="leading" spacing={2}>
          <Text>{`${entry.nickname} · ${localizeMessage(entry.title)}`}</Text><Hint>{`${entry.code ? `${entry.code} · ` : ""}${localizeMessage(entry.message)}`}</Hint>
        </VStack>)}
      </DisclosureGroup>}
    </Section>}
    <Section title={t("账号任务")} listSectionSeparator={hideTopSeparator}>
      {!accountStates.length && <Hint>{t("还没有账号")}</Hint>}
      {accountStates.map(({ account, tasks, summary, note }, index) => <DisclosureGroup key={account.uid}
        label={<HStack spacing={10} padding={{ vertical: 3 }}>
          <SymbolTile symbol={account.site === "cn" ? "person.crop.circle" : "globe"} />
          <VStack alignment="leading" spacing={3}>
            <Text font="headline">{account.nickname || account.uid}</Text>
            <Hint>{busy && !rows.length ? t("正在读取任务…") : summary}</Hint>
          </VStack>
        </HStack>}
        listRowSeparator={index === 0 ? hideTopSeparator : "visible"}
        isExpanded={expandedAccounts.includes(account.uid)}
        onChanged={value => setExpandedAccounts(current => value ? [...current, account.uid] : current.filter(uid => uid !== account.uid))}>
        {!!note && <Hint>{localizeMessage(note)}</Hint>}
        <AccountTaskDashboard uid={account.uid} tasks={tasks}
          canWrite={account.site === "cn" && !account.enterpriseId} busy={busy} refreshKey={extrasRevision}
          active={expandedAccounts.includes(account.uid)} />
      </DisclosureGroup>)}
    </Section>
  </List>
}

export function AccountTasksPage({ account }: { account: Account }) {
  useLanguage()
  const [tasks, setTasks] = useState<GrowthTask[]>([])
  const [loaded, setLoaded] = useState(false)
  const [extrasRevision, setExtrasRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [warning, setWarning] = useState("")
  async function refresh() {
    setBusy(true); setError(""); setWarning("")
    try { setTasks(await listTasks(account.uid, setWarning)) }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setLoaded(true); setExtrasRevision(value => value + 1); setBusy(false) }
  }
  useEffect(() => { void refresh() }, [account.uid])
  const [result, setResult] = useState("")
  const [creditChange, setCreditChange] = useState<{ before: number; after: number } | null>(null)
  async function action(task: GrowthTask) {
    if (busy) return
    setBusy(true); setError(""); setResult(""); setCreditChange(null)
    const readsBalance = canAutoProcessTask(task, account.site === "cn" && !account.enterpriseId)
    let before: number | undefined
    try {
      if (readsBalance) before = await refreshBalance(account.uid).then(value => value.credits).catch(() => undefined)
      setResult((await processTask(account.uid, task)).message)
      setTasks(await listTasks(account.uid, setWarning))
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally {
      if (readsBalance) {
        try {
          const after = (await refreshBalance(account.uid)).credits
          if (before != null && before >= 0 && after != null && after >= 0) setCreditChange({ before, after })
        } catch (cause) {
          const message = `余额刷新失败：${cause instanceof Error ? cause.message : String(cause)}`
          setError(previous => previous ? `${previous}\n${message}` : message)
        }
      }
      setBusy(false)
    }
  }
  const pendingTasks = tasks.filter(task => !task.claimed)
  const availableTasks = pendingTasks.filter(task => canAutoProcessTask(task, account.site === "cn" && !account.enterpriseId))
  return <List navigationTitle={t`${account.nickname}的任务`} toolbar={{ topBarTrailing: <Button title={t("刷新")} systemImage="arrow.clockwise" disabled={busy} action={() => void refresh()} /> }}>
    {busy && <Busy />}{!!result && <Text>{localizeMessage(result)}</Text>}{!!error && <Failure error={error} retry={() => void refresh()} />}
    {creditChange && <Hint>{t`上游积分余额：${formatCredit(creditChange.before)} → ${formatCredit(creditChange.after)}`}</Hint>}
    {!!warning && <Hint>{localizeMessage(warning)}</Hint>}
    {account.site !== "cn" && <Hint>{t("国际区任务当前只支持查询；接受、推进和领奖需在官方客户端操作。")}</Hint>}
    {loaded && <Section title={t("任务明细")}>
      <Hint>{t`${tasks.length} 项成长/小程序任务 · ${pendingTasks.length} 项未领取 · ${availableTasks.length} 项可自动执行`}</Hint>
      <Hint>{t("完整清单按来源折叠展示；已领取任务也可展开查看。活动任务和连登日历按账号单独读取。")}</Hint>
      <AccountTaskDashboard uid={account.uid} tasks={tasks} canWrite={account.site === "cn" && !account.enterpriseId}
        busy={busy} onAction={task => void action(task)} refreshKey={extrasRevision} />
    </Section>}
  </List>
}
