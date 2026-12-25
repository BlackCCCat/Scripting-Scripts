import { BarGanttChart, Chart, HStack, Rectangle, Text, VStack, ZStack } from "scripting"
import type { sleepTimeline } from "../data/sleepInsights"
import { palette, stageColor } from "../theme"
import { formatClock, formatHoursMinutes } from "../utils"
import { MetricTile, SoftCard } from "./common"

const labels = {
  asleepUnspecified: "未分期",
  asleepDeep: "深度",
  asleepCore: "核心",
  asleepREM: "眼动",
  awake: "清醒",
}
const rowHeight = 28
const stages = Object.keys(labels) as (keyof typeof labels)[]

export function SleepTimeline({ timeline }: { timeline: NonNullable<ReturnType<typeof sleepTimeline>> }) {
  const { blocks, start, end, awakenings, longestMinutes } = timeline
  const scale = { from: 0, to: (end - start) / 60000 }
  const rows = stages.map(stage => ({
    stage,
    label: labels[stage],
    marks: blocks.filter(block => block.stage === stage).map(block => ({
      label: labels[stage],
      start: (block.start - start) / 60000,
      end: (block.end - start) / 60000,
      foregroundStyle: stageColor(stage),
      size: { type: "fixed" as const, value: 9 },
      cornerRadius: 3,
    })),
  })).filter(row => row.stage !== "asleepUnspecified" || row.marks.length > 0)
  const clock = (time: number) => formatClock(new Date(time))

  return (
    <SoftCard title="睡眠轨迹">
      <HStack spacing={12}>
        <MetricTile label="夜间清醒" value={awakenings + " 次"} size={22} />
        <MetricTile label="最长连续睡眠" value={formatHoursMinutes(longestMinutes)} size={22} tone={palette.link} />
      </HStack>
      <HStack alignment="top" spacing={10}>
        <VStack alignment="trailing" spacing={0}>
          {rows.map(row => (
            <Text key={row.stage} font={12} foregroundStyle={palette.mutedInk} lineLimit={1}
              frame={{ height: rowHeight }}>{row.label}</Text>
          ))}
        </VStack>
        <VStack spacing={0} frame={{ maxWidth: "infinity" }}>
          {rows.map(row => (
            <ZStack key={row.stage} frame={{ height: rowHeight }}>
              <Rectangle fill={palette.line} frame={{ height: 0.5 }} />
              {row.marks.length ? (
                <Chart frame={{ height: rowHeight }} chartLegend="hidden"
                  chartXScale={scale} chartYScale={[row.label]} chartXAxis="hidden" chartYAxis="hidden">
                  <BarGanttChart labelOnYAxis marks={row.marks} />
                </Chart>
              ) : null}
            </ZStack>
          ))}
          <HStack spacing={0} padding={{ top: 5 }} font="caption2" foregroundStyle={palette.mutedInk}>
            <Text frame={{ maxWidth: "infinity", alignment: "leading" }}>{clock(start)}</Text>
            <Text frame={{ maxWidth: "infinity" }}>{clock((start + end) / 2)}</Text>
            <Text frame={{ maxWidth: "infinity", alignment: "trailing" }}>{clock(end)}</Text>
          </HStack>
        </VStack>
      </HStack>
      <Text font="caption" foregroundStyle={palette.mutedInk} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        仅统计入睡后到最后一次睡眠结束之间的清醒记录。
      </Text>
    </SoftCard>
  )
}
