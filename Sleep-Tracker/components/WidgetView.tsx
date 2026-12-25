import { HStack, Image, ProgressView, Spacer, Text, VStack } from "scripting"
import { Landscape } from "./Artwork"
import { BedtimeWidget, GoalWidget, TrendWidget } from "./WidgetTrends"
import { chargeColor, palette } from "../theme"
import type { DashboardBundle, DashboardDay } from "../data/dashboard"
import type { SleepTrackerSettings } from "../types"
import {
  average, dateKeyFromDate, effectiveInBedMinutes, formatClockFromISO, formatHoursMinutes,
  formatShortDateFromKey, formatWrappedClock, wrappedMinutes,
} from "../utils"

export type WidgetSize = "small" | "medium" | "large"

const leading = { maxWidth: "infinity", alignment: "leading" } as const

function Schedule(props: { day: DashboardDay; days: DashboardDay[]; roomy: boolean }) {
  const recent = props.days.filter(day => day.bedtimeISO && day.wakeISO).slice(-7)
  const times = recent.map(day => wrappedMinutes(day.bedtimeISO)!)
  const mean = average(times)
  const wake = average(recent.map(day => wrappedMinutes(day.wakeISO)!))
  const deviation = Math.sqrt(average(times.map(time => (time - mean) ** 2)))
  const label = times.length < 2 ? "暂无规律" : deviation <= 15 ? "非常规律"
    : deviation <= 30 ? "较规律" : deviation <= 45 ? "一般" : "不规律"

  return (
    <VStack spacing={props.roomy ? 5 : 3} frame={{ ...leading, maxHeight: "infinity" }}>
      <HStack spacing={3}>
        <Text font={14} fontWeight="semibold">作息时间</Text>
        <Spacer minLength={1} />
        <Text font={11} lineLimit={1} minScaleFactor={0.7} foregroundStyle="secondaryLabel">{label}</Text>
      </HStack>
      {[props.day.bedtimeISO, props.day.wakeISO].map((time, i) => (
        <HStack key={i} spacing={5}>
          <Image systemName={i ? "sunrise.fill" : "moon.fill"} font={14} frame={{ width: 19 }}
            foregroundStyle={i ? palette.awake : palette.link} />
          <Text font={props.roomy ? 31 : 24} fontWeight="semibold" lineLimit={1} minScaleFactor={0.7}>{formatClockFromISO(time)}</Text>
          <Spacer minLength={0} />
          <Text font={11} foregroundStyle="secondaryLabel">{i ? "起床" : "入睡"}</Text>
        </HStack>
      ))}
      <Text font={11} foregroundStyle="secondaryLabel" frame={leading}>最近 {recent.length} 晚均值</Text>
      <Text font={props.roomy ? 16 : 14} fontWeight="semibold" lineLimit={1} minScaleFactor={0.75} frame={leading} foregroundStyle={palette.positive}>
        {times.length ? formatWrappedClock(mean) + " 至 " + formatWrappedClock(wake) : "--"}
      </Text>
    </VStack>
  )
}

function Score(props: { day: DashboardDay | null; clear: boolean; roomy: boolean }) {
  const day = props.day
  const score = day?.sleepScore ?? null
  const tone = props.clear ? "label" : chargeColor(score)
  const rows = day ? [
    { label: "睡眠", minutes: day.totalSleepMinutes },
    { label: "深睡", minutes: day.sleepStages.asleepDeep },
    { label: "在床", minutes: effectiveInBedMinutes(day.totalSleepMinutes, day.totalInBedMinutes, day.awakeMinutes) },
  ] : []
  return (
    <VStack spacing={3} frame={{ ...leading, maxHeight: "infinity" }} foregroundStyle={props.clear ? "label" : "white"}>
      <HStack spacing={3}>
        <Text font={14} fontWeight="semibold">睡眠评分</Text>
        <Spacer minLength={1} />
        <Text font={11}>{formatShortDateFromKey(dateKeyFromDate(new Date()))}</Text>
      </HStack>
      <Text font={props.roomy ? 44 : 34} fontWeight="semibold" lineLimit={1} minScaleFactor={0.75}
        frame={leading} foregroundStyle={tone} widgetAccentable={props.clear}>
        {score == null ? "--" : score + "%"}
      </Text>
      {day ? <ProgressView value={(score ?? 0) / 100} total={1} progressViewStyle="linear" tint={tone}
        scaleEffect={{ x: 1, y: 2 }} frame={{ height: 10 }} /> : null}
      {day ? (
        <VStack spacing={props.roomy ? 3 : 2} frame={leading}>
          {rows.map(row => (
            <HStack key={row.label} spacing={4} frame={leading}>
              <Text font={props.roomy ? 14 : 12} fontWeight="medium">{row.label}</Text>
              <Spacer minLength={1} />
              <Text font={props.roomy ? 15 : 13} fontWeight="semibold" lineLimit={1} minScaleFactor={0.7}>
                {formatHoursMinutes(row.minutes)}
              </Text>
            </HStack>
          ))}
        </VStack>
      ) : <Text font={13} frame={leading}>暂无昨晚到今早的睡眠数据。</Text>}
    </VStack>
  )
}

type WidgetProps = {
  size: WidgetSize
  displayHeight: number
  settings: SleepTrackerSettings
  dashboard: DashboardBundle | null
  clear?: boolean
  preview?: boolean
  emptyMessage?: string
}

function widgetPadding({ size, displayHeight }: WidgetProps) {
  if (size === "large") return displayHeight < 326 ? 10 : 12
  return displayHeight < 154 ? 8 : 10
}

function Content(props: WidgetProps) {
  const { dashboard, settings, size, clear = false } = props
  const large = size === "large"
  const roomy = props.displayHeight >= 170
  if (size === "small") {
    // Do not substitute the latest historical night for today's missing sleep.
    const todayKey = dateKeyFromDate(new Date())
    const today = dashboard?.days.find(d => d.dateKey === todayKey && (d.totalSleepMinutes ?? 0) > 0) ?? null
    if (settings.widgetStyleSmall !== "schedule") return <Score day={today} clear={clear} roomy={roomy} />
    if (dashboard && today) return <Schedule day={today} days={dashboard.days} roomy={roomy} />
  }
  if (!dashboard?.latestDay || size === "small") {
    return (
      <VStack spacing={10} frame={leading}>
        <Text font="headline" frame={leading}>{size === "small" ? "作息时间" : "睡眠追踪"}</Text>
        <Text font="footnote" frame={leading}>
          {size === "small" ? "暂无昨晚到今早的睡眠数据。" : props.emptyMessage ?? "暂无可展示的睡眠数据。"}
        </Text>
      </VStack>
    )
  }
  const style = large ? settings.widgetStyleLarge : settings.widgetStyleMedium
  const layout = { large, clear, height: props.displayHeight - 2 * widgetPadding(props) }
  if (style === "goal") return <GoalWidget days={dashboard.days} goal={settings.sleepGoalMinutes} {...layout} />
  if (style === "bedtime") return <BedtimeWidget days={dashboard.days} {...layout} />
  return <TrendWidget dashboard={dashboard} latest={dashboard.latestDay} style={style} {...layout} />
}

export function WidgetView(props: WidgetProps) {
  const scenic = !props.clear && props.size === "small" && props.settings.widgetStyleSmall === "score"
  const surface = scenic ? "#0B2351" : palette.card
  return (
    <VStack
      spacing={0}
      padding={widgetPadding(props)}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
      background={scenic ? <Landscape scene="score" /> : props.preview ? surface : undefined}
      widgetBackground={props.preview || props.clear ? undefined : surface}
    >
      <Content {...props} />
    </VStack>
  )
}
