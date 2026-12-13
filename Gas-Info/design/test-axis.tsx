import {
  Chart,
  LineCategoryChart,
  ScrollView,
  Text,
  VStack,
} from "scripting"

// 测自定义刻度但不带 stride 的写法，找不卡死且紧凑的方案
const LABELS = ["10/16", "10/30", "11/13", "11/27", "12/11"]
const COLORS = {
  "92号": "#F5A623",
  "95号": "#E85D3F",
  "98号": "#4A90E2",
  "0号柴油": "#49A078",
} as const
const SERIES: Record<string, number[]> = {
  "92号": [7.98, 8.0, 7.95, 8.0, 8.02],
  "95号": [8.52, 8.55, 8.5, 8.55, 8.57],
  "98号": [9.1, 9.22, 9.12, 9.15, 9.22],
  "0号柴油": [7.6, 7.67, 7.6, 7.62, 7.67],
}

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

function Case({
  title,
  from,
  to,
  axisValues,
}: {
  title: string
  from: number
  to: number
  axisValues?: any
}) {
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
          chartYScale={{ from, to }}
          chartYAxis={axisValues ? { values: axisValues, valueLabel: { format: "number" }, gridLine: false } : undefined}
          chartForegroundStyleScale={COLORS}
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
        <Case title="1: 无自定义轴，7.4~9.5（自动刻度）" from={7.4} to={9.5} />
        <Case
          title="2: values=显式列表 7.5/8/8.5/9/9.5"
          from={7.4}
          to={9.5}
          axisValues={{ type: "values", values: [7.5, 8, 8.5, 9, 9.5] }}
        />
        <Case
          title="3: automatic desiredCount=4"
          from={7.4}
          to={9.5}
          axisValues={{ type: "automatic", desiredCount: 4 }}
        />
      </VStack>
    </ScrollView>
  )
}
