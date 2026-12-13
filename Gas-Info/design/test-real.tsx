import {
  Chart,
  LineCategoryChart,
  ScrollView,
  Text,
  VStack,
} from "scripting"
import { fetchOilPriceHistory, fetchOilPrices, matchProvince } from "../src/service"
import { getOilPriceSource } from "../src/settings"
import { FUELS, isValidFuelPrice } from "../src/types"

// 用真实趋势数据测试 Y 轴范围与折线越界问题。
// 取数在模块顶层用同步占位，实际数据通过 useState 异步填充。

const COLORS = {
  "92号": "#F5A623",
  "95号": "#E85D3F",
  "98号": "#4A90E2",
  "0号柴油": "#49A078",
} as const

const LABELS = ["10/16", "10/30", "11/13", "11/27", "12/11"]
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

function Card({ title, from, to }: { title: string; from?: number; to?: number }) {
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
          chartYScale={from != null && to != null ? { from, to } : undefined}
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
        <Text font={11}>真实量级：min 7.60 / max 9.22</Text>
        <Card title="A: 自动（无 chartYScale）" />
        <Card title="B: 7.37 ~ 9.42（-0.3/+0.2）" from={7.37} to={9.42} />
        <Card title="C: 7.4 ~ 9.5（-0.2/+0.28）" from={7.4} to={9.5} />
        <Card title="D: 7.0 ~ 10.0" from={7} to={10} />
      </VStack>
    </ScrollView>
  )
}
