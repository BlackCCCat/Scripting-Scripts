import {
  BarChart, BarStackChart, Chart, Circle, HStack, Image,
  ProgressView, RuleLineForValueChart, Spacer, Text, VStack, type Color,
} from "scripting"
import type { DashboardBundle, DashboardDay } from "../data/dashboard"
import { sleepGoalSummary } from "../data/sleepInsights"
import type { WidgetStyle } from "../types"
import { palette } from "../theme"
import {
  addDays, average, chunkArray, dateKeyFromDate, formatHoursMinutes, formatShortDateFromKey, formatWrappedClock,
  sleepEfficiencyPercent, weekdayLabelFromKey, wrappedMinutes,
} from "../utils"
import { Moonlet } from "./Artwork"
import { SleepRange } from "./SleepRange"

const leading = { maxWidth: "infinity", alignment: "leading" } as const
const fill = { maxWidth: "infinity", maxHeight: "infinity" } as const
type Layout = { large: boolean; clear: boolean; height: number }

function Title(props: { title: string; symbol: string; detail: string; large: boolean }) {
  return (
    <HStack spacing={5} frame={{ height: props.large ? 22 : 18 }}>
      <Image systemName={props.symbol} font={14} foregroundStyle={palette.link} widgetAccentable />
      <Text font={props.large ? 17 : 14} fontWeight="semibold" lineLimit={1}>{props.title}</Text>
      <Spacer minLength={2} />
      <Text font={12} lineLimit={1} minScaleFactor={0.75} foregroundStyle="secondaryLabel">{props.detail}</Text>
    </HStack>
  )
}

function Stat({ label, value, size }: { label: string; value: string; size: number }) {
  return (
    <HStack spacing={4} alignment="firstTextBaseline">
      <Text font={size > 17 ? 12 : 11} foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.7}>{label}</Text>
      <Text font={size} fontWeight="semibold" lineLimit={1} minScaleFactor={0.65}>{value}</Text>
    </HStack>
  )
}

export function BedtimeWidget({ days, large, clear }: Layout & { days: DashboardDay[] }) {
  const times = days.filter(day => (day.totalSleepMinutes ?? 0) > 0)
    .map(day => wrappedMinutes(day.bedtimeISO)).filter((v): v is number => v != null)
  const rows = chunkArray(days.slice(large ? -15 : -5), 5)
  const earliest = times.length ? formatWrappedClock(Math.min(...times)) : "--"
  const latest = times.length ? formatWrappedClock(Math.max(...times)) : "--"
  const count = times.filter(time => time <= 1380).length
  return (
    <VStack spacing={large ? 5 : 3} frame={fill}>
      <Title title="入睡时间" symbol="moon.fill" large={large} detail={"23:00 前 " + count + " 次"} />
      <HStack spacing={4}>
        <Stat label="平均入睡" value={formatWrappedClock(times.length ? average(times) : null)} size={large ? 19 : 16} />
        <Spacer minLength={2} />
        <Stat label="最早 / 最晚" value={earliest + " / " + latest} size={large ? 18 : 15} />
      </HStack>
      {rows.map((row, index) => (
        <HStack key={index} spacing={2} frame={fill}>
          {row.map(day => {
            const minutes = wrappedMinutes(day.bedtimeISO)
            return (
              <VStack key={day.dateKey} spacing={2} frame={fill}>
                <Text font={11} lineLimit={1} minScaleFactor={0.75} foregroundStyle={clear ? "label" : "secondaryLabel"}>
                  {formatShortDateFromKey(day.dateKey)}
                </Text>
                <Moonlet minutes={minutes} monochrome={clear} />
                <Text font={12} fontWeight="semibold" lineLimit={1} minScaleFactor={0.75}>{formatWrappedClock(minutes)}</Text>
              </VStack>
            )
          })}
        </HStack>
      ))}
    </VStack>
  )
}

export function GoalWidget({ days, goal, large, clear }: Layout & { days: DashboardDay[]; goal: number }) {
  const count = large ? 28 : 7
  const today = new Date()
  const byDate = new Map(days.map(day => [day.dateKey, day.totalSleepMinutes]))
  const dates = Array.from({ length: count }, (_, i) => {
    const key = dateKeyFromDate(addDays(today, i + 1 - count))
    const value = byDate.get(key)
    return { key, totalSleepMinutes: value != null && Number.isFinite(value) && value > 0 ? value : null }
  })
  const summary = sleepGoalSummary(dates, goal)
  return (
    <VStack spacing={large ? 4 : 5} frame={fill}>
      <Title title="睡眠目标" symbol="target" large={large} detail={"近 " + count + " 天 · 每晚 " + formatHoursMinutes(goal)} />
      <HStack spacing={6}>
        <Text font={large ? 18 : 16} fontWeight="semibold">
          {summary ? "达标 " + summary.reached + " / " + summary.recorded + " 晚" : "暂无记录"}
        </Text>
        <Spacer minLength={2} />
        <Text font={large ? 18 : 16} fontWeight="semibold" foregroundStyle={clear ? "label" : palette.positive}>
          {summary ? Math.round(summary.ratio * 100) + "%" : "--"}
        </Text>
      </HStack>
      <ProgressView value={summary?.ratio ?? 0} total={1} progressViewStyle="linear" tint={clear ? "label" : palette.accentDeep} />
      {chunkArray(dates, 7).map(row => (
        <HStack key={row[0].key} spacing={2} frame={fill}>
          {row.map(({ key, totalSleepMinutes: minutes }) => {
            const met = minutes != null && minutes >= goal
            return (
              <VStack key={key} spacing={2} frame={fill}>
                <Text font={10} lineLimit={1} minScaleFactor={0.7} foregroundStyle={clear ? "label" : "secondaryLabel"}>
                  {formatShortDateFromKey(key)}
                </Text>
                <Image systemName={minutes == null ? "circle.dashed" : met ? "checkmark.circle.fill" : "arrow.down.circle"}
                  resizable scaleToFit frame={{ maxWidth: "infinity", maxHeight: large ? 32 : 38 }}
                  foregroundStyle={clear ? "label" : minutes == null ? "secondaryLabel" : met ? palette.positive : palette.link}
                  accessibilityLabel={minutes == null ? "无记录" : met ? "达标" : "未达标"} />
                <Text font={11} fontWeight="medium" lineLimit={1} minScaleFactor={0.65}>
                  {formatHoursMinutes(minutes)}
                </Text>
              </VStack>
            )
          })}
        </HStack>
      ))}
    </VStack>
  )
}

function stageData(day: DashboardDay, clear: boolean) {
  const entries: [string, number, Color, number][] = [
    ["深度", day.sleepStages.asleepDeep, palette.sleepDeep, 0.42],
    ["核心", day.sleepStages.asleepCore, palette.sleepCore, 0.78],
    ["眼动", day.sleepStages.asleepREM, palette.sleepREM, 0.56],
    ["清醒", day.awakeMinutes ?? day.sleepStages.awake, palette.awake, 1],
  ]
  return entries.map(([category, minutes, tone, alpha]) => ({
    label: day.dateKey, category, value: minutes / 60,
    foregroundStyle: clear ? "label" as const : tone,
    opacity: clear ? alpha : 1,
  }))
}

function Legend({ latest, large, clear }: Pick<Layout, "large" | "clear"> & { latest: DashboardDay }) {
  const rows = chunkArray(stageData(latest, clear), large ? 2 : 4)
  return (
    <VStack spacing={2}>
      {rows.map((row, index) => (
        <HStack key={index} spacing={large ? 14 : 4}>
          {row.map(item => (
            <HStack key={item.category} spacing={3} frame={large ? leading : undefined}>
              <Circle fill={item.foregroundStyle} opacity={item.opacity} frame={{ width: 6, height: 6 }} />
              <Text font={large ? 12 : 10} lineLimit={1}>{item.category}</Text>
              {large ? <Spacer minLength={1} /> : null}
              {large ? <Text font={13} fontWeight="semibold" lineLimit={1} minScaleFactor={0.7}>
                {formatHoursMinutes(item.value * 60)}
              </Text> : null}
            </HStack>
          ))}
        </HStack>
      ))}
    </VStack>
  )
}

type PlotProps = Layout & { days: DashboardDay[]; style: WidgetStyle; goal: number }

function Plot({ days, style, goal, clear, large, height }: PlotProps) {
  const regularity = style === "regularity"
  const stages = style === "stages"
  const marks = stages ? days.flatMap(day => stageData(day, clear)) : []
  const bars = days.map((day, i) => ({
    label: day.dateKey, value: (day.totalSleepMinutes ?? 0) / 60, cornerRadius: 4,
    foregroundStyle: clear ? "label" as const : i === days.length - 1 ? palette.accent : palette.sleepCore,
    opacity: clear && i !== days.length - 1 ? 0.65 : 1,
    width: { type: "ratio" as const, value: 0.62 },
  }))
  const maxHours = Math.max(stages ? 0 : goal, ...days.map(day =>
    ((day.totalSleepMinutes ?? 0) + (stages ? day.awakeMinutes ?? day.sleepStages.awake : 0)) / 60))
  const top = Math.max(1, Math.ceil(maxHours))
  const labels = regularity ? ["22:00", "04:00", "10:00"] : [String(top), String(top / 2), "0"]
  const tickHeight = 14
  const inset = large ? tickHeight / 2 : 0
  const labelHeight = large ? 15 : 13
  const gap = 3
  const h = Math.max(28, height - inset - gap - labelHeight)
  return (
    <HStack spacing={0} alignment="top" frame={{ height }}>
      {large ? (
        <VStack spacing={h / 2 - tickHeight}>
          {labels.map(label => (
            <Text key={label} font={11} lineLimit={1} minScaleFactor={0.8}
              foregroundStyle={clear ? "label" : "secondaryLabel"} frame={{ width: regularity ? 38 : 22, height: tickHeight }}>
              {label}
            </Text>
          ))}
        </VStack>
      ) : null}
      <VStack spacing={gap} padding={{ top: inset }} frame={{ maxWidth: "infinity" }}>
        {regularity ? (
          <HStack spacing={0} frame={{ height: h }}>
            {days.map(day => (
              <VStack key={day.dateKey} frame={{ maxWidth: "infinity" }}>
                <SleepRange start={wrappedMinutes(day.bedtimeISO)} end={wrappedMinutes(day.wakeISO)}
                  height={h} width={large ? 19 : 17} monochrome={clear} />
              </VStack>
            ))}
          </HStack>
        ) : (
          <Chart frame={{ height: h }} chartLegend="hidden" chartXAxis="hidden" chartYAxis="hidden"
            chartYScale={{ from: 0, to: top }}
            chartForegroundStyleScale={stages ? Object.fromEntries(marks.map(m => [m.category, m.foregroundStyle])) : undefined}>
            {stages ? <BarStackChart marks={marks} /> : <BarChart marks={bars} />}
            {stages ? null : <RuleLineForValueChart marks={[{
              value: goal, foregroundStyle: clear ? "label" : palette.accentDeep, lineStyle: { dash: [3, 3], lineWidth: 1 },
            }]} />}
          </Chart>
        )}
        <HStack spacing={0} frame={{ height: labelHeight }}>
          {days.map(day => (
            <Text key={day.dateKey} font={11} lineLimit={1} minScaleFactor={0.7}
              foregroundStyle={clear ? "label" : "secondaryLabel"} frame={{ maxWidth: "infinity" }}>
              {large ? formatShortDateFromKey(day.dateKey) : weekdayLabelFromKey(day.dateKey).slice(-1)}
            </Text>
          ))}
        </HStack>
      </VStack>
    </HStack>
  )
}

export function TrendWidget(props: Layout & {
  style: WidgetStyle
  latest: DashboardDay
  dashboard: DashboardBundle
}) {
  const { dashboard, latest, style, large, clear, height } = props
  const regularity = style === "regularity"
  const stages = style === "stages"
  const days = dashboard.days.filter(day =>
    (day.totalSleepMinutes ?? 0) > 0 && (!regularity || (day.bedtimeISO && day.wakeISO))).slice(-7)
  const bed = days.map(day => wrappedMinutes(day.bedtimeISO) ?? 0)
  const wake = days.map(day => wrappedMinutes(day.wakeISO) ?? 0)
  const avgBed = formatWrappedClock(days.length ? average(bed) : null)
  const avgWake = formatWrappedClock(days.length ? average(wake) : null)
  const avgDuration = formatHoursMinutes(dashboard.averageSleepMinutes)
  const duration = formatHoursMinutes(latest.totalSleepMinutes)
  const goal = dashboard.goalHours + " 小时"
  const gap = large ? 5 : 3
  const summaryHeight = large ? 25 : 20
  const footerHeight = large ? (stages ? 36 : 20) : 0
  const chartHeight = height - (large ? 22 : 18) - summaryHeight - footerHeight - gap * (large ? 3 : 2)
  const statSize = large ? 19 : 15
  const firstLabel = regularity ? "平均入睡" : stages ? (large ? "最近一晚" : "最近一晚深睡") : "近 30 天平均"
  const firstValue = regularity ? avgBed : stages ? (large ? duration : formatHoursMinutes(latest.sleepStages.asleepDeep)) : avgDuration
  return (
    <VStack spacing={gap} frame={fill}>
      <Title title={stages ? "睡眠阶段" : regularity ? "睡眠规律" : "睡眠时长"}
        symbol={stages ? "chart.bar.fill" : regularity ? "clock.fill" : "bed.double.fill"}
        detail={"最近 " + days.length + " 晚"} large={large} />
      <HStack spacing={4} frame={{ height: summaryHeight }}>
        <Stat label={firstLabel} value={firstValue} size={statSize} />
        <Spacer minLength={2} />
        {stages && !large ? <Legend latest={latest} large={false} clear={clear} /> : (
          <Stat label={regularity ? "平均起床" : stages ? "恢复性睡眠" : "每晚目标"}
            value={regularity ? avgWake : stages ? formatHoursMinutes(latest.sleepStages.asleepDeep + latest.sleepStages.asleepREM) : goal}
            size={statSize} />
        )}
      </HStack>
      {days.length ? (
        <Plot days={days} style={style} large={large} clear={clear} goal={dashboard.goalHours} height={chartHeight} />
      ) : <Text font="caption" foregroundStyle="secondaryLabel" frame={{ height: chartHeight }}>暂无完整作息记录</Text>}
      {large ? (
        <HStack spacing={4} frame={{ height: footerHeight }}>
          {stages ? <Legend latest={latest} large clear={clear} /> : (
            <HStack spacing={4}>
              <Stat label={regularity ? "最晚入睡" : "最近一晚"}
                value={regularity ? formatWrappedClock(bed.length ? Math.max(...bed) : null) : duration} size={15} />
              <Spacer minLength={2} />
              <Stat label={regularity ? "最早起床" : "睡眠效率"}
                value={regularity ? formatWrappedClock(wake.length ? Math.min(...wake) : null)
                  : Math.round(sleepEfficiencyPercent(latest.totalSleepMinutes, latest.totalInBedMinutes)) + "%"} size={15} />
            </HStack>
          )}
        </HStack>
      ) : null}
    </VStack>
  )
}
