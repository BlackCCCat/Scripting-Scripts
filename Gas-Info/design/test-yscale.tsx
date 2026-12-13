import {
  Chart,
  LineCategoryChart,
  ScrollView,
  Text,
  VStack,
} from "scripting"

// 用真实量级数据（min 7.67 / max 9.22）测 Y 轴范围，确认线不越出刻度
const LABELS = ["10/16", "10/30", "11/13", "11/27", "12/11"]
const SERIES: Record<string, number[]> = {
  "92号": [7.98, 8.0, 7.95, 8.0, 8.02],
  "95号": [8.52, 8.55, 8.5, 8.55, 8.57],
  "98号": [9.1, 9.22, 9.12, 9.15, 9.22],
  "0号柴油": [7.6, 7.67, 7.6, 7.62, 7.67],
}
const COLORS = {
  "92号": "#F5A623",
  "95号": "#E85D3F",
  "98号": "#4A90E2",
  "0号柴油": "#49A078",
} as const

function marks() {
  return Object.keys(SERIES).flatMap(cat =>
    LABELS.map((label, i) => ({
      label,
      value: SERIES[cat][i],
      category: cat,
      lineStyle: { lineWidth: 2 },
    }))
  )
}

function Case({ title, yScale }: { title: string; yScale?: { from: number; to: number } }) {
  return (
    <VStack spacing={2} alignment="leading" frame={{ maxWidth: "infinity" }}>
      <Text font={11} fontWeight="semibold">{title}</Text>
      <VStack
        frame={{ width: 329, height: 120 }}
        padding={6}
        background={{ style: "#151518", shape: { type: "rect", cornerRadius: 12 } }}
      >
        <Chart
          chartLegend="hidden"
          chartYScale={yScale}
          chartForegroundStyleScale={COLORS as any}
          frame={{ maxWidth: "infinity", height: 96 }}
        >
          <LineCategoryChart labelOnYAxis={false} marks={marks()} />
        </Chart>
      </VStack>
    </VStack>
  )
}

export default function Preview() {
  return (
    <ScrollView>
      <VStack spacing={14} padding={12} frame={{ maxWidth: "infinity" }}>
        <Case title="A: 无 chartYScale（自动）" />
        <Case title="B: 7.37 ~ 9.42（min-0.3 / max+0.2）" yScale={{ from: 7.37, to: 9.42 }} />
        <Case title="C: 7.0 ~ 10.0" yScale={{ from: 7, to: 10 }} />
        <Case title="D: 7.5 ~ 9.5" yScale={{ from: 7.5, to: 9.5 }} />
      </VStack>
    </ScrollView>
  )
}
