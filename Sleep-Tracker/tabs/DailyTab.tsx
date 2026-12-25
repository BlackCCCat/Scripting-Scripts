import {
  BarChart,
  Button,
  Chart,
  HStack,
  Picker,
  ProgressView,
  ScrollView,
  ScrollViewReader,
  Text,
  VStack,
  useEffect,
  useMemo,
  useRef,
  type ScrollViewProxy,
  useState,
} from "scripting"
import { buildStageSummary, STAGE_FILTERS, type StageFilter } from "../data/stages"
import { buildDashboardBundle } from "../data/dashboard"
import { sleepTimeline } from "../data/sleepInsights"
import { SleepTimeline } from "../components/SleepTimeline"
import { DatePill, MetricTile, ScoreHero, SleepPage, SoftCard, StageRows } from "../components/common"
import { palette } from "../theme"
import type { SleepTrackerSettings, SleepTrackerSnapshot } from "../types"
import { DAILY_AROUND_TODAY_DAYS } from "../data/mock"
import {
  addDays,
  average,
  clamp,
  dateKeyFromDate,
  formatClockFromISO,
  formatHoursMinutes,
  formatMonthDayFromKey,
  formatPercent,
  formatUpdatedAt,
  sleepEfficiencyRatio,
  startOfDay,
  wrappedMinutes,
  formatWrappedClock,
  weekdayLabelFromKey,
} from "../utils"

function buildDailyStageAxisValues(marks: Array<{ value: number }>) {
  const maxValue = Math.max(0.01, ...marks.map((item) => item.value))
  const ceiling =
    maxValue <= 0.25
      ? 0.25
      : maxValue <= 0.5
        ? 0.5
        : maxValue <= 0.75
          ? 0.75
          : maxValue <= 1
            ? 1
            : maxValue <= 2
              ? Math.ceil(maxValue * 2) / 2
              : Math.ceil(maxValue)
  return [ceiling, ceiling * 2 / 3, ceiling / 3, 0]
}

function formatStageAxisValue(value: number) {
  if (value <= 0) return "0"
  if (value < 1) return `${Math.round(value * 60)}m`
  if (Number.isInteger(value)) return `${value}h`
  return `${Math.round(value * 10) / 10}h`
}

export function DailyTab(props: {
  isActive: boolean
  snapshot: SleepTrackerSnapshot | null
  settings: SleepTrackerSettings
  loading: boolean
  error: string | null
}) {
  const today = startOfDay(new Date())
  const todayKey = dateKeyFromDate(today)
  const dashboard = useMemo(
    () => buildDashboardBundle(props.snapshot, props.settings, props.snapshot?.queryDays ?? 30),
    [props.snapshot, props.settings, todayKey],
  )
  const calendarDays = useMemo(() =>
    Array.from({ length: DAILY_AROUND_TODAY_DAYS * 2 + 1 }, (_, i) => {
      const key = dateKeyFromDate(addDays(today, i - DAILY_AROUND_TODAY_DAYS))
      return { key, weekday: weekdayLabelFromKey(key).slice(-1) }
    }), [todayKey])
  const [selectedKey, setSelectedKey] = useState(todayKey)
  const [stageFilter, setStageFilter] = useState<StageFilter>("全部")
  const scrollProxyRef = useRef<ScrollViewProxy | null>(null)

  useEffect(() => {
    if (!props.isActive) return
    setSelectedKey(todayKey)
    scrollProxyRef.current?.scrollTo(todayKey, "center")
  }, [props.isActive, todayKey])

  function selectDate(key: string) {
    // The date targets already exist. Animate the scroll, not the charts below it.
    void withAnimation(Animation.smooth({ duration: 0.28 }), () => {
      scrollProxyRef.current?.scrollTo(key, "center")
    })
    setSelectedKey(key)
  }

  const selectedDay = dashboard?.days.find(day => day.dateKey === selectedKey) ?? null
  const timeline = useMemo(() => {
    if (!selectedDay?.sleepNightKey || !selectedDay.totalSleepMinutes) return null
    const night = props.snapshot?.nights.find(item => item.nightKey === selectedDay.sleepNightKey)
    return night?.segments?.length ? sleepTimeline(night.segments) : null
  }, [selectedDay, props.snapshot])
  const stageRows = buildStageSummary(selectedDay?.totalSleepMinutes ? [selectedDay] : [])
  const marks = stageRows.map(row => ({
    label: row.label,
    value: (row.minutes ?? 0) / 60,
    foregroundStyle: row.tone,
    width: { type: "ratio" as const, value: 0.55 },
    cornerRadius: 4,
  }))
  const displayStageChartMarks = marks.filter(mark => stageFilter === "全部" || mark.label === stageFilter)
  const stageAxisValues = buildDailyStageAxisValues(marks)
  const restorativeMinutes =
    (selectedDay?.sleepStages.asleepDeep ?? 0) + (selectedDay?.sleepStages.asleepREM ?? 0)
  const restorativeRatio = selectedDay?.totalSleepMinutes
    ? clamp(restorativeMinutes / Math.max(1, selectedDay.totalSleepMinutes), 0, 1)
    : 0
  const restorativePercent = selectedDay?.totalSleepMinutes ? Math.round(restorativeRatio * 100) : null
  const restorativeTone =
    restorativePercent == null
      ? palette.line
      : restorativePercent >= 40
        ? palette.accentDeep
        : restorativePercent >= 30
          ? palette.sleepCore
          : restorativePercent >= 20
            ? palette.okay
            : palette.poor
  const regularityDays = useMemo(() => dashboard?.days
    .filter(day => (day.totalSleepMinutes ?? 0) > 0 && day.bedtimeISO && day.wakeISO)
    .slice(-7) ?? [], [dashboard])
  const averageBedtime = average(
    regularityDays.map((day) => wrappedMinutes(day.bedtimeISO)).filter((value): value is number => value != null)
  )
  const averageWake = average(
    regularityDays.map((day) => wrappedMinutes(day.wakeISO)).filter((value): value is number => value != null)
  )

  const sleep = selectedDay?.totalSleepMinutes
  const efficiency = sleep ? formatPercent(sleepEfficiencyRatio(sleep, selectedDay?.totalInBedMinutes)) : "--"

  return (
    <SleepPage
      title="每日"
      trailing={
        <HStack spacing={10}>
          <Text font="subheadline" foregroundStyle={palette.mutedInk}>
            {formatMonthDayFromKey(selectedKey)} {weekdayLabelFromKey(selectedKey)}
          </Text>
          <Button title="今天" action={() => selectDate(todayKey)} />
        </HStack>
      }
    >
      <ScrollViewReader>
        {(proxy) => {
          scrollProxyRef.current = proxy
          return (
            <ScrollView axes="horizontal" defaultScrollAnchor="center" scrollIndicator="hidden" frame={{ height: 62 }}>
              <HStack spacing={4} animation={{ animation: Animation.easeOut(0.18), value: selectedKey }}>
                {calendarDays.map(({ key, weekday }) => (
                  <DatePill
                    key={key}
                    id={key}
                    labelTop={weekday}
                    labelBottom={key.slice(-2)}
                    selected={key === selectedKey}
                    onPress={() => selectDate(key)}
                  />
                ))}
              </HStack>
            </ScrollView>
          )
        }}
      </ScrollViewReader>
      {props.error ? <Text font="caption" foregroundStyle={palette.poor}>{props.error}</Text> : null}
      {props.loading && !dashboard ? <ProgressView progressViewStyle="circular" /> : null}

      <ScoreHero
        score={selectedDay?.sleepScore ?? null}
        left={formatClockFromISO(selectedDay?.bedtimeISO) + " 入睡"}
        right={formatClockFromISO(selectedDay?.wakeISO) + " 起床"}
      />
      <SoftCard title="睡眠总览" trailing={<Text font="subheadline" foregroundStyle={palette.positive}>效率 {efficiency}</Text>}>
        <HStack spacing={18}>
          <MetricTile label="睡眠时长" value={formatHoursMinutes(sleep)}
            progress={(sleep ?? 0) / props.settings.sleepGoalMinutes}
            hint={"目标 " + props.settings.sleepGoalMinutes / 60 + "h"} progressTone={palette.sleepCore} />
          <MetricTile label="恢复性睡眠" value={sleep ? formatHoursMinutes(restorativeMinutes) : "--"}
            progress={restorativeRatio} hint={restorativePercent == null ? "--" : restorativePercent + "%"}
            progressTone={restorativeTone} />
        </HStack>
      </SoftCard>

      <SoftCard title="睡眠阶段">
        <Picker
          title="睡眠阶段筛选"
          pickerStyle="segmented" labelsHidden
          value={stageFilter}
          onChanged={(value: string) => setStageFilter(value as StageFilter)}
        >
          {STAGE_FILTERS.map((filter) => (
            <Text key={filter} tag={filter}>
              {filter}
            </Text>
          ))}
        </Picker>

        <HStack alignment="top" spacing={10}>
          <VStack spacing={24}>
            {stageAxisValues.map((value) => (
              <Text
                key={value}
                font="caption2"
                foregroundStyle={palette.mutedInk}
                frame={{ width: 32, height: 16, alignment: "trailing" }}
              >
                {formatStageAxisValue(value)}
              </Text>
            ))}
          </VStack>
          <VStack spacing={8} padding={{ top: 8 }} frame={{ maxWidth: "infinity" }}>
            <Chart
              frame={{ maxWidth: "infinity", minHeight: 120, maxHeight: 120 }}
              chartLegend="hidden"
              chartXAxis="hidden"
              chartYAxis="hidden"
              chartYScale={{ from: 0, to: stageAxisValues[0] ?? 1 }}
            >
              <BarChart marks={displayStageChartMarks} />
            </Chart>
            <HStack alignment="top" spacing={0} frame={{ maxWidth: "infinity" }}>
              {displayStageChartMarks.map((item) => (
                <Text
                  key={item.label}
                  font="caption2"
                  foregroundStyle={palette.mutedInk}
                  frame={{ maxWidth: "infinity", alignment: "center" }}
                >
                  {item.label}
                </Text>
              ))}
            </HStack>
          </VStack>
        </HStack>

        <StageRows rows={stageRows} />
      </SoftCard>
      {timeline ? <SleepTimeline timeline={timeline} /> : null}
      <SoftCard title="睡眠规律" trailing={<Text font="caption" foregroundStyle={palette.mutedInk}>最近 7 次</Text>}>
        <HStack spacing={12}>
          <MetricTile label="平均入睡" value={regularityDays.length ? formatWrappedClock(averageBedtime) : "--"} />
          <MetricTile label="平均起床" value={regularityDays.length ? formatWrappedClock(averageWake) : "--"} />
        </HStack>
      </SoftCard>
      <Text font="caption" foregroundStyle={palette.mutedInk}>
        {props.loading ? "更新中…" : (props.settings.useMockData ? "演示数据" : "Apple 健康") + " · 更新于 " + (props.snapshot ? formatUpdatedAt(props.snapshot.generatedAtISO) : "--")}
      </Text>
    </SleepPage>
  )
}
