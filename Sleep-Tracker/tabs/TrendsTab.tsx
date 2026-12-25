import {
  BarChart,
  BarStackChart,
  Chart,
  HStack,
  Picker,
  ProgressView,
  RuleLineForValueChart,
  ScrollView,
  Spacer,
  Text,
  VStack,
  useState,
} from "scripting"
import { buildStageSummary, STAGE_FILTERS, type StageFilter } from "../data/stages"
import { buildDashboardBundle, type DashboardDay } from "../data/dashboard"
import { sleepGoalSummary } from "../data/sleepInsights"
import { Moonlet } from "../components/Artwork"
import { SleepRange } from "../components/SleepRange"
import { plotHeight, TrendPlot } from "../components/TrendPlot"
import { MetricTile, ScoreHero, SleepPage, SoftCard, StageRows } from "../components/common"
import { palette, stageColor } from "../theme"
import type { SleepTrackerSettings, SleepTrackerSnapshot } from "../types"
import {
  addDays,
  average,
  clamp,
  dateKeyFromDate,
  formatWrappedClock,
  wrappedMinutes,
  weekdayLabelFromKey,
  formatHoursMinutes,
  formatMonthDayFromKey,
  pad2,
  parseDateKey,
  sleepEfficiencyPercent,
  startOfDay,
} from "../utils"

type TrendMode = "week" | "month" | "year" | "all"
type TrendBucket = { key: string; label: string; days: DashboardDay[] }

const MODE_OPTIONS: Array<{ key: TrendMode; label: string }> = [
  { key: "week", label: "周" },
  { key: "month", label: "月" },
  { key: "year", label: "年" },
  { key: "all", label: "全部" },
]

function startOfWeek(date: Date): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const day = copy.getDay()
  const offset = day === 0 ? -6 : 1 - day
  copy.setDate(copy.getDate() + offset)
  return copy
}

function endOfWeek(date: Date): Date {
  const start = startOfWeek(date)
  return new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6, 23, 59, 59, 999)
}

function shiftMonth(date: Date, offset: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + offset, 1)
}

function periodBounds(mode: TrendMode, allDays: DashboardDay[]) {
  const now = new Date()

  if (mode === "all") {
    return {
      start: allDays[0] ? parseDateKey(allDays[0].dateKey) : new Date(now.getFullYear(), 0, 1),
      end: allDays[allDays.length - 1] ? parseDateKey(allDays[allDays.length - 1].dateKey) : now,
      label: "全部",
      secondary: `${allDays.length}天`,
    }
  }

  if (mode === "week") {
    const target = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    return {
      start: startOfWeek(target),
      end: endOfWeek(target),
      label: "本周",
      secondary: `${target.getMonth() + 1}月`,
    }
  }

  if (mode === "month") {
    const monthStart = shiftMonth(now, 0)
    return {
      start: monthStart,
      end: new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0, 23, 59, 59, 999),
      label: "本月",
      secondary: `${monthStart.getMonth() + 1}月`,
    }
  }

  const year = now.getFullYear()
  return {
    start: new Date(year, 0, 1),
    end: new Date(year, 11, 31, 23, 59, 59, 999),
    label: "今年",
    secondary: `${year}`,
  }
}

function periodDays(allDays: DashboardDay[], mode: TrendMode) {
  const bounds = periodBounds(mode, allDays)
  const filtered =
    mode === "all"
      ? allDays
      : allDays.filter((day) => {
          const current = parseDateKey(day.dateKey)
          return current >= bounds.start && current <= bounds.end
        })
  return { bounds, filtered }
}

function buildDurationBuckets(days: DashboardDay[], mode: TrendMode): TrendBucket[] {
  const now = startOfDay(new Date())

  if (mode === "week" || mode === "month") {
    const dayMap = new Map(days.map((day) => [day.dateKey, day]))
    const start = mode === "week" ? startOfWeek(now) : new Date(now.getFullYear(), now.getMonth(), 1)
    const count = mode === "week" ? 7 : new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()

    return new Array(count).fill(null).map((_, index) => {
      const date = addDays(start, index)
      const key = dateKeyFromDate(date)
      const existing = dayMap.get(key)
      return {
        key,
        label: mode === "week" ? weekdayLabelFromKey(key) : key.slice(-2),
        days: existing ? [existing] : [],
      }
    })
  }

  if (mode === "year") {
    const year = now.getFullYear()
    const groups = new Map<string, DashboardDay[]>()
    for (const day of days) {
      const date = parseDateKey(day.dateKey)
      const key = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`
      const list = groups.get(key) ?? []
      list.push(day)
      groups.set(key, list)
    }

    return new Array(12).fill(null).map((_, index) => {
      const key = `${year}-${pad2(index + 1)}`
      return {
        key,
        label: pad2(index + 1),
        days: groups.get(key) ?? [],
      }
    })
  }

  const currentYear = now.getFullYear()
  const startYear = days.length
    ? Math.min(...days.map((day) => parseDateKey(day.dateKey).getFullYear()))
    : currentYear
  const groups = new Map<string, DashboardDay[]>()
  for (const day of days) {
    const yearKey = `${parseDateKey(day.dateKey).getFullYear()}`
    const list = groups.get(yearKey) ?? []
    list.push(day)
    groups.set(yearKey, list)
  }

  return new Array(currentYear - startYear + 1).fill(null).map((_, index) => {
    const year = startYear + index
    const key = `${year}`
    return {
      key,
      label: key,
      days: groups.get(key) ?? [],
    }
  })
}

function currentDurationBucketKey(mode: TrendMode): string {
  const now = startOfDay(new Date())
  if (mode === "year") return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`
  if (mode === "all") return `${now.getFullYear()}`
  return dateKeyFromDate(now)
}

function regularityScore(values: number[]): number {
  if (!values.length) return 0
  const mean = average(values)
  const deviation = average(values.map((value) => Math.abs(value - mean)))
  return Math.round(clamp(100 - deviation * 0.9, 0, 100))
}

function calendarBucketLabel(bucket: TrendBucket, mode: TrendMode): string {
  if (mode === "year" || mode === "all") return bucket.label
  return formatMonthDayFromKey(bucket.key).replace("月", "/").replace("日", "")
}

function buildCalendarItems(buckets: TrendBucket[], mode: TrendMode) {
  return buckets.map((bucket) => {
    const times = bucket.days.map((day) => wrappedMinutes(day.bedtimeISO)).filter((v): v is number => v != null)
    return {
      key: bucket.key,
      label: calendarBucketLabel(bucket, mode),
      minutes: times.length ? average(times) : null,
    }
  })
}

function buildDurationAxisValues(marks: Array<{ value: number }>, goal: number) {
  const max = Math.max(1, goal, ...marks.map((item) => item.value))
  const unit = max >= 100 ? 10 : max >= 40 ? 5 : 1
  const step = Math.ceil(max / (unit * 3)) * unit
  return [step * 3, step * 2, step, 0]
}

const STAGE_CHART_COLOR_SCALE = {
  深度: stageColor("asleepDeep"),
  核心: stageColor("asleepCore"),
  眼动: stageColor("asleepREM"),
  清醒: stageColor("awake"),
} as const

function buildStageAxisValues(marks: Array<{ label: string; value: number }>, filter: StageFilter) {
  if (!marks.length) return [1.5, 1, 0.5, 0]
  const values =
    filter === "全部"
      ? [...marks.reduce((map, item) => map.set(item.label, (map.get(item.label) ?? 0) + item.value), new Map<string, number>()).values()]
      : marks.map((item) => item.value)
  const maxValue = Math.max(0.01, ...values)
  const steps = [1 / 12, 1 / 6, 0.25, 0.5, 1, 1.5, 2, 3, 4, 5, 10, 20]
  const step = steps.find((item) => item * 3 >= maxValue) ?? Math.ceil(maxValue / 3)
  return [step * 3, step * 2, step, 0]
}

function formatStageAxisValue(value: number) {
  if (value <= 0) return "0"
  if (value < 1) return `${Math.round(value * 60)}m`
  if (Number.isInteger(value)) return `${value}h`
  return `${Math.round(value * 10) / 10}h`
}

function buildDurationChartMarks(buckets: TrendBucket[], mode: TrendMode) {
  const current = currentDurationBucketKey(mode)
  return buckets.map((bucket) => {
    const sleepMinutes = bucket.days.map((day) => day.totalSleepMinutes ?? 0)
    const durationMinutes =
      mode === "year" || mode === "all"
        ? sleepMinutes.reduce((sum, value) => sum + value, 0)
        : bucket.days.length
          ? average(sleepMinutes)
          : 0
    return {
      key: bucket.key,
      label: bucket.label,
      value: Math.round((durationMinutes / 60) * 10) / 10,
      width: { type: "fixed" as const, value: mode === "week" ? 17 : 12 },
      cornerRadius: 4,
      foregroundStyle: bucket.key === current ? palette.accent : palette.sleepCore,
    }
  })
}

function buildDisplayStageMarks(buckets: TrendBucket[], filter: StageFilter, mode: TrendMode) {
  return buckets.flatMap(bucket => {
    const rows = buildStageSummary(bucket.days)
    // Restorative is REM + deep, not an additional stacked interval.
    const selected = filter === "全部" ? rows.slice(0, 4).reverse() : rows.filter(row => row.label === filter)
    return selected.map(row => ({
      label: bucket.label,
      category: row.label,
      value: (row.minutes ?? 0) / 60 / Math.max(1, bucket.days.length),
      foregroundStyle: row.tone,
      width: { type: "fixed" as const, value: mode === "week" ? 17 : 12 },
    }))
  })
}

function buildRegularityColumns(buckets: TrendBucket[]) {
  return buckets.map((bucket) => {
    const bedtimes = bucket.days.map(day => wrappedMinutes(day.bedtimeISO)).filter((v): v is number => v != null)
    const wakeTimes = bucket.days.map(day => wrappedMinutes(day.wakeISO)).filter((v): v is number => v != null)
    return {
      dateKey: bucket.key,
      start: bedtimes.length ? average(bedtimes) : null,
      end: wakeTimes.length ? average(wakeTimes) : null,
    }
  })
}

function safeMin(values: number[], fallback = 0): number {
  return values.length ? Math.min(...values) : fallback
}

function safeMax(values: number[], fallback = 0): number {
  return values.length ? Math.max(...values) : fallback
}

function scrollAnchorForKey<T>(items: T[], currentKey: string, getKey: (item: T) => string) {
  if (items.length <= 1) return { x: 0, y: 0.5 }
  const index = items.findIndex((item) => getKey(item) === currentKey)
  if (index <= 0) return { x: 0, y: 0.5 }
  return { x: clamp(index / Math.max(1, items.length - 1), 0, 1), y: 0.5 }
}

export function TrendsTab(props: {
  snapshot: SleepTrackerSnapshot | null
  settings: SleepTrackerSettings
}) {
  const [mode, setMode] = useState<TrendMode>("month")
  const [stageFilter, setStageFilter] = useState<StageFilter>("全部")

  const dashboard = buildDashboardBundle(props.snapshot, props.settings, props.snapshot?.queryDays ?? 365)
  const today = startOfDay(new Date())
  const sourceDays = (dashboard?.days ?? []).filter(
    (day) => parseDateKey(day.dateKey) <= today
  )
  const { bounds, filtered: days } = periodDays(sourceDays, mode)
  const sleepDays = days.filter((day) => (day.totalSleepMinutes ?? 0) > 0)
  const hasRealData = sleepDays.length > 0
  const goalSummary = sleepGoalSummary(sleepDays, props.settings.sleepGoalMinutes)
  const buckets = buildDurationBuckets(sleepDays, mode)
  const goal = mode === "week" || mode === "month" ? props.settings.sleepGoalMinutes / 60 : 0
  const averageScore = Math.round(average(sleepDays.map((day) => day.sleepScore ?? 0)))
  const averageSleep = Math.round(average(sleepDays.map((day) => day.totalSleepMinutes ?? 0)))
  const averageEfficiency = average(
    sleepDays.map((day) => sleepEfficiencyPercent(day.totalSleepMinutes, day.totalInBedMinutes))
  )
  const stageSummary = buildStageSummary(sleepDays)
  const durationChartMarks = buildDurationChartMarks(buckets, mode)
  const durationAxisValues = buildDurationAxisValues(durationChartMarks, goal)
  const stageMarks = buildDisplayStageMarks(buckets, stageFilter, mode)
  const stageAxisValues = buildStageAxisValues(stageMarks, stageFilter)
  const calendarItems = buildCalendarItems(buckets, mode)
  const bedtimes = sleepDays.map((day) => wrappedMinutes(day.bedtimeISO)).filter((value): value is number => value != null)
  const wakeTimes = sleepDays.map((day) => wrappedMinutes(day.wakeISO)).filter((value): value is number => value != null)
  const avgBedtime = bedtimes.length ? average(bedtimes) : null
  const avgWake = wakeTimes.length ? average(wakeTimes) : null
  const earlyBedCount = sleepDays.filter((day) => {
    const bedtime = wrappedMinutes(day.bedtimeISO)
    return bedtime != null && bedtime <= 23 * 60
  }).length
  const regularityColumns = buildRegularityColumns(buckets)
  const bedtimeRegularity = bedtimes.length ? regularityScore(bedtimes) : null
  const wakeRegularity = wakeTimes.length ? regularityScore(wakeTimes) : null
  const anchor = scrollAnchorForKey(buckets, currentDurationBucketKey(mode), (item) => item.key)
  const scrollWidth = mode === "month" ? buckets.length * 22
    : mode === "all" && buckets.length > 8 ? buckets.length * 36 : undefined
  const plot = { columns: buckets, scrollWidth, anchor }
  const period = mode === "week"
    ? formatMonthDayFromKey(dateKeyFromDate(bounds.start)) + " 至 " + formatMonthDayFromKey(dateKeyFromDate(bounds.end))
    : mode === "month" ? bounds.start.getFullYear() + "年" + bounds.secondary
    : mode === "year" ? bounds.secondary + "年" : bounds.start.getFullYear() + " 至 " + today.getFullYear() + "年"
  const efficiency = hasRealData ? Math.round(averageEfficiency) + "%" : "--"

  return (
    <SleepPage title="趋势" trailing={<Text font="subheadline" foregroundStyle={palette.mutedInk}>{period}</Text>}>
      <Picker title="趋势范围" labelsHidden pickerStyle="segmented" value={mode} onChanged={(value: string) => setMode(value as TrendMode)}>
        {MODE_OPTIONS.map((option) => <Text key={option.key} tag={option.key}>{option.label}</Text>)}
      </Picker>
      <ScoreHero
        average
        score={hasRealData ? averageScore : null}
        left={"平均时长  " + (hasRealData ? formatHoursMinutes(averageSleep) : "--")}
        right={"平均效率  " + efficiency}
      />

      <SoftCard title="睡眠时长" trailing={
        <Text font="caption" foregroundStyle={palette.positive}>
          {goal ? "目标 " + goal + " 小时" : mode === "year" ? "每月总时长" : "每年总时长"}
        </Text>
      }>
        <TrendPlot {...plot} name={"duration-" + mode} axis={durationAxisValues.map(String)}>
          <Chart frame={{ height: plotHeight }} chartLegend="hidden" chartXAxis="hidden" chartYAxis="hidden"
            chartYScale={{ from: 0, to: durationAxisValues[0] }}>
            <BarChart marks={durationChartMarks} />
            {goal ? <RuleLineForValueChart marks={[{
              value: goal, foregroundStyle: palette.accentDeep, lineStyle: { dash: [3, 3], lineWidth: 1 },
            }]} /> : null}
          </Chart>
        </TrendPlot>
        <HStack font="caption" foregroundStyle={palette.mutedInk}>
          <Text>最长  {hasRealData ? formatHoursMinutes(safeMax(sleepDays.map((d) => d.totalSleepMinutes ?? 0))) : "--"}</Text>
          <Spacer />
          <Text>最短  {hasRealData ? formatHoursMinutes(safeMin(sleepDays.map((d) => d.totalSleepMinutes ?? 0))) : "--"}</Text>
        </HStack>
        {goalSummary ? (
          <VStack spacing={7}>
            <HStack spacing={8} font="subheadline" fontWeight="medium">
              <Text>达标 {goalSummary.reached} / {goalSummary.recorded} 晚</Text>
              <Spacer minLength={2} />
              <Text foregroundStyle={palette.positive}>{Math.round(goalSummary.ratio * 100)}%</Text>
            </HStack>
            <ProgressView progressViewStyle="linear" value={goalSummary.ratio} total={1} tint={palette.accentDeep} />
            <Text font="caption" foregroundStyle={palette.mutedInk} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              每晚目标 {formatHoursMinutes(props.settings.sleepGoalMinutes)} · {goalSummary.averageShortfall
                ? "未达标的晚上平均少睡 " + formatHoursMinutes(goalSummary.averageShortfall)
                : "有记录的晚上均已达标"}
            </Text>
          </VStack>
        ) : null}
      </SoftCard>

      <SoftCard title="睡眠阶段" trailing={
        <Text font="caption" foregroundStyle={palette.mutedInk}>{bounds.label}合计 · 效率 {efficiency}</Text>
      }>
        <Picker title="睡眠阶段筛选" labelsHidden pickerStyle="segmented" value={stageFilter} onChanged={(value: string) => setStageFilter(value as StageFilter)}>
          {STAGE_FILTERS.map((filter) => <Text key={filter} tag={filter}>{filter}</Text>)}
        </Picker>
        <TrendPlot {...plot} name={"stage-" + mode} axis={stageAxisValues.map(formatStageAxisValue)}>
          <Chart frame={{ height: plotHeight }} chartLegend="hidden" chartXAxis="hidden" chartYAxis="hidden"
            chartYScale={{ from: 0, to: stageAxisValues[0] }} chartForegroundStyleScale={STAGE_CHART_COLOR_SCALE}>
            {stageFilter === "全部" ? <BarStackChart marks={stageMarks} /> : <BarChart marks={stageMarks} />}
          </Chart>
        </TrendPlot>
        <StageRows rows={stageSummary} />
      </SoftCard>

      <SoftCard title="入睡时间" trailing={
        <Text font="caption" foregroundStyle={palette.mutedInk}>23:00 前 {hasRealData ? earlyBedCount : "--"} 次</Text>
      }>
        <HStack spacing={10}>
          <MetricTile label="平均入睡" value={formatWrappedClock(avgBedtime)} size={21} />
          <MetricTile label="最早 / 最晚" size={21}
            value={bedtimes.length ? formatWrappedClock(safeMin(bedtimes)) + " / " + formatWrappedClock(safeMax(bedtimes)) : "-- / --"} />
        </HStack>
        <ScrollView key={"calendar-" + mode} axes="horizontal" scrollIndicator="hidden"
          defaultScrollAnchor={anchor} scrollTargetBehavior="viewAligned" frame={{ height: 74 }}>
          <HStack spacing={0} scrollTargetLayout>
            {calendarItems.map(item => (
              <VStack key={item.key} spacing={4} frame={mode === "week" ? { height: 74 } : { width: 48, height: 74 }}
                containerRelativeFrame={mode === "week" ? { axes: "horizontal", count: 7, span: 1, spacing: 0 } : undefined}>
                <Text font={11} lineLimit={1} minScaleFactor={0.75} foregroundStyle={palette.mutedInk}>{item.label}</Text>
                <Moonlet minutes={item.minutes} size={31} />
                <Text font={11} lineLimit={1} minScaleFactor={0.75}>{formatWrappedClock(item.minutes)}</Text>
              </VStack>
            ))}
          </HStack>
        </ScrollView>
      </SoftCard>

      <SoftCard title="睡眠规律">
        <HStack spacing={12}>
          <MetricTile label="入睡规律" value={bedtimeRegularity == null ? "--" : bedtimeRegularity + "%"}
            tone={palette.link} hint={"平均入睡  " + formatWrappedClock(avgBedtime)} />
          <MetricTile label="起床规律" value={wakeRegularity == null ? "--" : wakeRegularity + "%"}
            tone={palette.positive} hint={"平均起床  " + formatWrappedClock(avgWake)} />
        </HStack>
        <TrendPlot {...plot} name={"regularity-" + mode} axis={["22:00", "01:00", "04:00", "07:00", "10:00"]}>
          <HStack spacing={0} frame={{ height: plotHeight }}>
            {regularityColumns.map((item) => (
              <VStack key={item.dateKey} frame={{ maxWidth: "infinity" }}>
                <SleepRange start={item.start} end={item.end} height={plotHeight} width={13} />
              </VStack>
            ))}
          </HStack>
        </TrendPlot>
        <HStack font="caption" foregroundStyle={palette.mutedInk}>
          <Text>最晚入睡  {bedtimes.length ? formatWrappedClock(safeMax(bedtimes)) : "--"}</Text>
          <Spacer />
          <Text>最早起床  {wakeTimes.length ? formatWrappedClock(safeMin(wakeTimes)) : "--"}</Text>
        </HStack>
      </SoftCard>
    </SleepPage>
  )
}
