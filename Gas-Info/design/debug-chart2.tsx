import {
  Chart,
  HStack,
  LineCategoryChart,
  ScrollView,
  Spacer,
  Text,
  VStack,
} from "scripting"

// 复现 widget 内部环境：容器 maxHeight infinity + 自定轴配置 + 24 点真实形状数据
const COLORS = {
  "92号": "#F5A623",
  "95号": "#E85D3F",
  "98号": "#4A90E2",
  "0号柴油": "#49A078",
} as const

const DATES = Array.from({ length: 24 }, (_, i) => `${(i % 12) + 1}/${(i % 28) + 1}`)
const BASE: Record<string, number> = { "92号": 7.3, "95号": 7.9, "98号": 8.5, "0号柴油": 6.9 }

function marks() {
  return Object.keys(BASE).flatMap(cat =>
    DATES.map((label, i) => ({
      label,
      value: BASE[cat] + i * 0.03,
      category: cat,
      interpolationMethod: "catmullRom" as const,
      symbolSize: 0,
      lineStyle: { lineWidth: 2 },
    }))
  )
}

function AxisChart({ height, axes }: { height: number; axes: boolean }) {
  return (
    <Chart
      chartXAxis={
        axes
          ? {
              valueLabel: { format: "number" },
              gridLine: { stroke: { lineWidth: 1, dash: [2, 3] } },
              tick: false,
            }
          : "hidden"
      }
      chartYAxis={
        axes
          ? {
              values: { type: "stride", by: 0.5 },
              valueLabel: { format: "number" },
              gridLine: false,
              tick: false,
            }
          : "hidden"
      }
      chartLegend="hidden"
      chartYScale={{ from: 6.6, to: 8.1 }}
      chartForegroundStyleScale={COLORS as any}
      frame={{ maxWidth: "infinity", height }}
    >
      <LineCategoryChart labelOnYAxis={false} marks={marks()} />
    </Chart>
  )
}

function Row({ title, height, axes }: { title: string; height: number; axes: boolean }) {
  return (
    <VStack spacing={0} frame={{ width: 329, height: 155 }} background={{ style: "#121215", shape: { type: "rect", cornerRadius: 24 } }}>
      <VStack spacing={0} padding={{ horizontal: 12, vertical: 9 }} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <HStack frame={{ maxWidth: "infinity" }}>
          <Text font={10} fontWeight="bold" foregroundStyle="white">河南</Text>
          <Spacer />
          <Text font={8} foregroundStyle="rgba(255,255,255,0.4)">{title}</Text>
        </HStack>
        <HStack spacing={8} padding={{ top: 4 }} frame={{ maxWidth: "infinity", maxHeight: "infinity" }} alignment="top">
          <VStack spacing={0} frame={{ width: 96, maxHeight: "infinity" }} alignment="leading">
            {Object.keys(BASE).map(cat => (
              <HStack key={cat} spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }} alignment="center">
                <Text font={9} foregroundStyle="rgba(255,255,255,0.6)">{cat}</Text>
                <Spacer />
                <Text font={15} fontWeight="bold" foregroundStyle="white">{BASE[cat].toFixed(2)}</Text>
              </HStack>
            ))}
          </VStack>
          <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
            <AxisChart height={height} axes={axes} />
          </VStack>
        </HStack>
      </VStack>
    </VStack>
  )
}

export default function Preview() {
  return (
    <ScrollView>
      <VStack spacing={12} padding={12} frame={{ maxWidth: "infinity" }}>
        <Text font={12} fontWeight="semibold">1: 96pt 带轴（widget 环境复现）</Text>
        <Row title="96 axes" height={96} axes />
        <Text font={12} fontWeight="semibold">2: 96pt 无轴</Text>
        <Row title="96 noaxes" height={96} axes={false} />
        <Text font={12} fontWeight="semibold">3: 80pt 带轴</Text>
        <Row title="80 axes" height={80} axes />
      </VStack>
    </ScrollView>
  )
}
