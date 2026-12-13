import {
  Chart,
  HStack,
  LineCategoryChart,
  ScrollView,
  Text,
  VStack,
} from "scripting"

// 排查：图表在 96pt 高度 + 固定 Y 轴范围下能否渲染
const LABELS = ["10/23", "11/06", "11/20", "12/04", "12/13"]
const SERIES: Record<string, number[]> = {
  "92号": [7.86, 7.92, 7.95, 7.99, 8.02],
  "95号": [8.38, 8.45, 8.47, 8.52, 8.57],
  "98号": [8.98, 9.06, 9.12, 9.18, 9.22],
  "0号柴油": [7.48, 7.55, 7.58, 7.62, 7.67],
}

function marks() {
  return Object.keys(SERIES).flatMap(cat =>
    LABELS.map((label, i) => ({
      label,
      value: SERIES[cat][i],
      category: cat,
      interpolationMethod: "catmullRom" as const,
      symbolSize: 0,
      lineStyle: { lineWidth: 2 },
    }))
  )
}

function Case({ title, children }: { title: string; children: any }) {
  return (
    <VStack spacing={4} alignment="leading" frame={{ maxWidth: "infinity" }}>
      <Text font={12} fontWeight="semibold">{title}</Text>
      {children}
    </VStack>
  )
}

export default function Preview() {
  return (
    <ScrollView>
      <VStack spacing={16} padding={12} frame={{ maxWidth: "infinity" }}>
        <Case title="A: 96pt + Y 范围 7.3~9.4">
          <Chart
            chartLegend="hidden"
            chartYScale={{ from: 7.3, to: 9.4 }}
            frame={{ maxWidth: "infinity", height: 96 }}
          >
            <LineCategoryChart labelOnYAxis={false} marks={marks()} />
          </Chart>
        </Case>

        <Case title="B: 96pt + 无 Y 范围">
          <Chart
            chartLegend="hidden"
            frame={{ maxWidth: "infinity", height: 96 }}
          >
            <LineCategoryChart labelOnYAxis={false} marks={marks()} />
          </Chart>
        </Case>

        <Case title="C: 160pt + Y 范围">
          <Chart
            chartLegend="hidden"
            chartYScale={{ from: 7.3, to: 9.4 }}
            frame={{ maxWidth: "infinity", height: 160 }}
          >
            <LineCategoryChart labelOnYAxis={false} marks={marks()} />
          </Chart>
        </Case>

        <Case title="D: 96pt + 宽度固定 220">
          <Chart
            chartLegend="hidden"
            chartYScale={{ from: 7.3, to: 9.4 }}
            frame={{ width: 220, height: 96 }}
          >
            <LineCategoryChart labelOnYAxis={false} marks={marks()} />
          </Chart>
        </Case>
      </VStack>
    </ScrollView>
  )
}
