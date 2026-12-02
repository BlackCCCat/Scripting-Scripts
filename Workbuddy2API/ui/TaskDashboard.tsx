import { Button, DisclosureGroup, Grid, GridRow, HStack, Image, Link, Spacer, Text, VStack, useEffect, useState } from "scripting"
import { currentLanguage, localizedAlert, localizeMessage, t } from "../local/localization"
import { useLanguage } from "./useLanguage"
import { canProcessTask, taskAction, taskUnavailableReason } from "../local/tasks"
import { fetchCampaignActivities, fetchStreakStatus, type CampaignActivity, type CampaignTask, type GrowthTask, type StreakStatus } from "../local/upstream"
import { accent, alertError, Busy, Hint, insetSurface } from "./Shared"

const text = (error: unknown) => error instanceof Error ? error.message : String(error)
const formatTime = (value: string | number) => new Date(value).toLocaleString(currentLanguage())
const growthStatus = (value: string) => ({ not_accepted: t("未接取"), accepted: t("已接取"), completed: t("已完成"), claimed: t("已领取") })[value] ?? t(value)
const tierStatus = (value: string) => ({ available: t("可兑换"), locked: t("未解锁"), claimed: t("已兑换") })[value] ?? t(value)

function CopyPath({ value, title }: { value: string; title: string }) {
  useLanguage()
  return <Button title={title} systemImage="doc.on.doc" buttonStyle="borderless" action={() => {
    void Pasteboard.setString(value).then(() => localizedAlert({ message: t("已复制到剪贴板") })).catch(alertError)
  }} />
}

function TaskDestination({ url }: { url?: string }) {
  useLanguage()
  if (!url) return null
  if (/^https?:\/\//i.test(url)) return <Link url={url}><HStack spacing={5}><Image systemName="arrow.up.right.square" /><Text>{t("打开任务链接")}</Text></HStack></Link>
  if (/^(workbuddy|weixin):\/\//i.test(url)) return <CopyPath value={url} title={t("复制任务深链")} />
  return <Hint>{t("上游任务链接格式不可用")}</Hint>
}

function TaskRowLabel({ title, detail, state }: { title: string; detail: string; state?: "claimed" | "claimable" | "locked" }) {
  useLanguage()
  return <HStack spacing={8}>
    <Text font="subheadline" frame={{ maxWidth: "infinity", alignment: "leading" }}>{t(title)}</Text>
    {state === "claimed" ? <Image systemName="checkmark.circle.fill" foregroundStyle="systemGreen" accessibilityLabel={t("已领取")} />
      : <Text font="caption" monospacedDigit foregroundStyle={state === "claimable" ? "systemOrange" : "secondaryLabel"}>{detail}</Text>}
  </HStack>
}

function GrowthRow({ task, canWrite, busy, onAction }: {
  task: GrowthTask; canWrite: boolean; busy?: boolean; onAction?: (task: GrowthTask) => void
}) {
  useLanguage()
  const time = task.completedAt ? t`完成于 ${formatTime(task.completedAt)}` : task.claimedAt ? t`本机领取于 ${formatTime(task.claimedAt)}` : ""
  const status = task.claimed ? t("已领取") : task.locked ? t("未解锁") : task.claimable ? t("可领奖") : growthStatus(task.accept_status)
  const progress = task.current == null || task.target == null ? t("进度未知") : `${task.current}/${task.target}`
  const state = task.claimed ? "claimed" : task.locked ? "locked" : task.claimable ? "claimable" : undefined
  return <DisclosureGroup label={<TaskRowLabel title={task.title} detail={state === "locked" || state === "claimable" ? status : progress} state={state} />}
    listRowSeparator="visible">
    <VStack alignment="leading" spacing={6} padding={{ vertical: 4 }}>
      <Hint>{`${status} · ${progress}`}</Hint>
      <Hint>{t`任务代码：${task.task_code}`}</Hint>
      {(task.rewardCredit != null || task.rewardEnergy != null) && <Hint>{t`奖励${task.rewardCredit != null ? t` ${task.rewardCredit} 积分` : ""}${task.rewardEnergy != null ? t` ${task.rewardEnergy} 能量` : ""}`}</Hint>}
      {!!time && <Hint>{time}</Hint>}
      {!!(task.task_desc || task.description) && <Hint>{localizeMessage(task.task_desc || task.description)}</Hint>}
      <TaskDestination url={task.jump_url} />
      {onAction && canProcessTask(task, canWrite) && <Button title={t(taskAction(task))} systemImage={task.claimable ? "gift" : "bolt.fill"}
        buttonStyle="borderless" disabled={busy} action={() => onAction(task)} />}
      {!task.claimed && !canProcessTask(task, canWrite) && <Hint>{localizeMessage(taskUnavailableReason(task, canWrite))}</Hint>}
    </VStack>
  </DisclosureGroup>
}

function CampaignRow({ task }: { task: CampaignTask }) {
  useLanguage()
  const done = !!task.claimedAt
  const claimable = !done && (!!task.completedAt || task.current >= task.target)
  const status = done ? t("已领取") : claimable ? t("可领取") : t("未完成")
  return <DisclosureGroup label={<TaskRowLabel title={task.title} detail={claimable ? t("待领取") : `${task.current}/${task.target}`}
    state={done ? "claimed" : claimable ? "claimable" : undefined} />} listRowSeparator="visible">
    <VStack alignment="leading" spacing={6} padding={{ vertical: 4 }}>
      <Hint>{t`${status} · ${task.current}/${task.target} · ${task.credit} 积分`}</Hint>
      <Hint>{t`任务代码：${task.code}`}</Hint>
      {task.kind === "app" && <Hint>{t("需在手机端完成")}</Hint>}
      {!!task.claimedAt && <Hint>{t`领取于 ${formatTime(task.claimedAt)}`}</Hint>}
      {!!task.completedAt && !task.claimedAt && <Hint>{t`完成于 ${formatTime(task.completedAt)}`}</Hint>}
      {!!task.jumpUrl && <TaskDestination url={task.jumpUrl} />}
    </VStack>
  </DisclosureGroup>
}

function StreakCalendar({ status }: { status: StreakStatus }) {
  useLanguage()
  const byDate = new Map(status.heatmap.map(cell => [cell.date, cell]))
  const end = status.heatmap.length ? (/^\d{4}-\d{2}-\d{2}$/.test(status.today ?? "") ? status.today : status.heatmap.at(-1)?.date) : undefined
  const endTime = end ? Date.parse(`${end}T00:00:00Z`) : NaN
  const cells = Number.isFinite(endTime) ? Array.from({ length: 28 }, (_, index) => {
    const date = new Date(endTime - (27 - index) * 86_400_000).toISOString().slice(0, 10)
    return byDate.get(date) ?? { date, score: null }
  }) : []
  const first = cells[0]?.date
  const lead = first ? (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7 : 0
  const padded = [...Array.from({ length: lead }, () => null), ...cells]
  const rows = Array.from({ length: Math.ceil(padded.length / 7) }, (_, index) => padded.slice(index * 7, index * 7 + 7))
  const hits = cells.filter(cell => cell.score != null && cell.score > 0).length
  return <VStack alignment="leading" spacing={10}>
    <Hint>{cells.length ? t`近 28 天 · ${hits} 天有记录 · 缺失日期显示未知` : t("上游没有返回日历数据")}</Hint>
    {!!cells.length && <Grid horizontalSpacing={4} verticalSpacing={5}>
      <GridRow>{[t("一"), t("二"), t("三"), t("四"), t("五"), t("六"), t("日")].map(day => <Text key={day} font="caption2" foregroundStyle="secondaryLabel" frame={{ minWidth: 24 }}>{day}</Text>)}</GridRow>
      {rows.map((row, index) => <GridRow key={index}>{Array.from({ length: 7 }, (_, column) => {
        const cell = row[column]
        if (!cell) return <Spacer key={column} frame={{ width: 24, height: 26 }} />
        const active = (cell.score ?? 0) > 0
        const strength = cell.score == null || cell.score <= 2 ? 0.16 : cell.score <= 5 ? 0.25 : 0.34
        return <Text key={cell.date} font="caption2" monospacedDigit
          foregroundStyle={cell.date === status.today ? accent : cell.score == null ? "secondaryLabel" : "label"}
          frame={{ minWidth: 24, minHeight: 26 }}
          background={{ style: active ? { color: "systemGreen", opacity: strength } : insetSurface, shape: { type: "rect", cornerRadius: 6 } }}
          accessibilityLabel={`${cell.date}，${cell.score == null ? t("状态未知") : t`${cell.score} 分`}`}>{cell.date.slice(-2)}</Text>
      })}</GridRow>)}
    </Grid>}
    {!!status.today && <Hint>{t`上游日期 ${status.today}${status.todayActive == null ? "" : status.todayActive ? t(" · 今日有记录") : t(" · 今日暂无记录")}`}</Hint>}
  </VStack>
}

export function AccountTaskDashboard({ uid, tasks, canWrite, busy, onAction, refreshKey, active = true }: {
  uid: string; tasks: GrowthTask[]; canWrite: boolean; busy?: boolean; onAction?: (task: GrowthTask) => void; refreshKey: number; active?: boolean
}) {
  useLanguage()
  const [campaigns, setCampaigns] = useState<CampaignActivity[] | null>(null)
  const [streak, setStreak] = useState<StreakStatus | null>(null)
  const [campaignError, setCampaignError] = useState("")
  const [streakError, setStreakError] = useState("")
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    if (!canWrite || !active) return
    let alive = true
    setLoading(true); setCampaignError(""); setStreakError(""); setCampaigns(null); setStreak(null)
    void (async () => {
      try { const next = await fetchStreakStatus(uid); if (alive) setStreak(next) }
      catch (error) { if (alive) setStreakError(text(error)) }
      try { const next = await fetchCampaignActivities(uid); if (alive) setCampaigns(next) }
      catch (error) { if (alive) setCampaignError(text(error)) }
      if (alive) setLoading(false)
    })()
    return () => { alive = false }
  }, [uid, canWrite, active, refreshKey])
  const groups = [
    { key: "growth", title: t("成长任务"), rows: tasks.filter(task => !task.miniprogram) },
    { key: "mini", title: t("小程序链式任务"), rows: tasks.filter(task => task.miniprogram) },
  ]
  return <>
    {groups.map(group => <DisclosureGroup key={group.key} title={t`${group.title} · ${group.rows.length} 项`} listRowSeparator="visible">
      {!group.rows.length && <Hint>{t("上游未下发此类任务")}</Hint>}
      {group.rows.filter(task => !task.claimed).map(task => <GrowthRow key={task.task_code} task={task} canWrite={canWrite} busy={busy} onAction={onAction} />)}
      {group.rows.some(task => task.claimed) && <DisclosureGroup title={t`已领取 · ${group.rows.filter(task => task.claimed).length} 项`}>
        {group.rows.filter(task => task.claimed).map(task => <GrowthRow key={task.task_code} task={task} canWrite={canWrite} />)}
      </DisclosureGroup>}
    </DisclosureGroup>)}
    {canWrite && <DisclosureGroup title={t`活动任务${campaigns ? t` · ${campaigns.reduce((sum, item) => sum + item.tasks.length, 0)} 项` : ""}`} listRowSeparator="visible">
      {loading && <Busy text={t("正在读取活动任务…")} />}
      {!!campaignError && <Hint>{t`活动任务读取失败：${localizeMessage(campaignError)}`}</Hint>}
      {campaigns?.map(activity => <DisclosureGroup key={activity.code} title={t`${t(activity.title)} · ${activity.tasks.length} 项`} listRowSeparator="visible">
        {!!activity.error && <Hint>{t`读取失败：${localizeMessage(activity.error)}`}</Hint>}
        {!activity.error && !activity.tasks.length && <Hint>{t("上游当前未下发活动任务")}</Hint>}
        {activity.tasks.filter(task => !task.claimedAt).map(task => <CampaignRow key={task.code} task={task} />)}
        {activity.tasks.some(task => task.claimedAt) && <DisclosureGroup title={t`已领取 · ${activity.tasks.filter(task => task.claimedAt).length} 项`}>
          {activity.tasks.filter(task => task.claimedAt).map(task => <CampaignRow key={task.code} task={task} />)}
        </DisclosureGroup>}
        <Hint>{t("上游未提供活动页网页链接，可复制小程序内部路径。")}</Hint>
        <CopyPath value={activity.pagePath} title={t("复制小程序页面路径")} />
      </DisclosureGroup>)}
    </DisclosureGroup>}
    {canWrite && <DisclosureGroup title={t("连登日历")} listRowSeparator="visible">
      {loading && <Busy text={t("正在读取连登状态…")} />}
      {!!streakError && <Hint>{t`连登状态读取失败：${localizeMessage(streakError)}`}</Hint>}
      {streak && <VStack alignment="leading" spacing={8}>
        <Hint>{t`连登 ${streak.days == null ? t("未读取") : t`${streak.days} 天`} · 补签卡 ${streak.makeupCards == null ? t("未读取") : streak.makeupCards} · 抽奖 ${streak.lotteryChances == null ? t("未读取") : streak.lotteryChances} 次`}</Hint>
        {!!streak.nextTier && streak.nextTierRemaining != null && <Hint>{t`距 ${streak.nextTier} 档还差 ${streak.nextTierRemaining} 天`}</Hint>}
        {streak.tiers?.map(tier => <Hint key={tier.name}>{t`${tier.name} 档 · ${tierStatus(tier.status)}${tier.credit ? t` · ${tier.credit} 积分` : ""}${tier.energy ? t` · ${tier.energy} 能量` : ""}`}</Hint>)}
        <StreakCalendar status={streak} />
        {!!streak.error && <Hint>{t`部分状态读取失败：${localizeMessage(streak.error)}`}</Hint>}
      </VStack>}
    </DisclosureGroup>}
  </>
}
