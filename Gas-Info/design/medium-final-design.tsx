import {
  Chart,
  HStack,
  Image,
  LineCategoryChart,
  ScrollView,
  Spacer,
  Text,
  VStack,
} from "scripting"

// 中号小组件最终方案：左四行油价（选中项加框）+ 右四色趋势折线（带刻度）+ 底部调价
// 仅用于看设计稿，不参与正式运行；尺寸按 329x155 还原。

const CARD_W = 329
const CARD_H = 155
const BG = "#121215"
const TEXT = "white"
const SUB = "rgba(255,255,255,0.62)"
const MUTED = "rgba(255,255,255,0.38)"

const PROVINCE = "河南"
const DATE = "12-13"
const PREFERRED = "95"

const COLORS = {
  "92": "#F5A623",
  "95": "#E85D3F",
  "98": "#4A90E2",
  "0": "#49A078",
} as const
type FuelKey = keyof typeof COLORS

const FUEL_ROWS: { code: FuelKey; label: string; price: string }[] = [
  { code: "92", label: "92号", price: "8.02" },
  { code: "95", label: "95号", price: "8.57" },
  { code: "98", label: "98号", price: "9.22" },
  { code: "0", label: "0号柴油", price: "7.67" },
]

const LABELS = ["10/23", "11/06", "11/20", "12/04", "12/13"]
const SERIES: Record<FuelKey, number[]> = {
  "92": [7.86, 7.92, 7.95, 7.99, 8.02],
  "95": [8.38, 8.45, 8.47, 8.52, 8.57],
  "98": [8.98, 9.06, 9.12, 9.18, 9.22],
  "0": [7.48, 7.55, 7.58, 7.62, 7.67],
}

function trendMarks() {
  return FUEL_ROWS.flatMap(row =>
    LABELS.map((label, i) => ({
      label,
      value: SERIES[row.code][i],
      category: row.label,
      interpolationMethod: "catmullRom" as const,
      symbolSize: 0,
      lineStyle: { lineWidth: 2 },
    }))
  )
}

function TrendChart({ height }: { height: number }) {
  return (
    <Chart
      chartXAxis={{
        valueLabel: { format: "number" },
        gridLine: {
          stroke: { lineWidth: 1, dash: [2, 3] },
        },
        tick: false,
      }}
      chartYAxis={{
        values: { type: "stride", by: 0.5 },
        valueLabel: { format: "number" },
        gridLine: false,
        tick: false,
      }}
      chartLegend="hidden"
      chartYScale={{ from: 7.3, to: 9.4 }}
      chartForegroundStyleScale={{
        "92号": COLORS["92"],
        "95号": COLORS["95"],
        "98号": COLORS["98"],
        "0号柴油": COLORS["0"],
      } as any}
      frame={{ maxWidth: "infinity", height }}
    >
      <LineCategoryChart labelOnYAxis={false} marks={trendMarks()} />
    </Chart>
  )
}

function Card({ children }: { children: any }) {
  return (
    <VStack
      spacing={0}
      frame={{ width: CARD_W, height: CARD_H }}
      clipShape={{ type: "rect", cornerRadius: 24, style: "continuous" }}
      background={{ style: BG, shape: { type: "rect", cornerRadius: 24, style: "continuous" } }}
    >
      {children}
    </VStack>
  )
}

function Caption({ index, name, note }: { index: string; name: string; note: string }) {
  return (
    <HStack spacing={8} frame={{ width: CARD_W }}>
      <Text font={12} fontWeight="bold" foregroundStyle={COLORS["92"]}>{index}</Text>
      <Text font={12} fontWeight="semibold" foregroundStyle={TEXT}>{name}</Text>
      <Text font={11} foregroundStyle={MUTED} lineLimit={1}>{note}</Text>
    </HStack>
  )
}

/**
 * 方案 1 主体
 * boxStyle: "fill" = 半透明底色框；"outline" = 描边框（无底色）
 */
function Variant({ boxStyle }: { boxStyle: "fill" | "outline" }) {
  return (
    <Card>
      <VStack spacing={0} padding={{ horizontal: 12, vertical: 9 }} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <HStack frame={{ maxWidth: "infinity" }}>
          <Image systemName="location.fill" font={8} foregroundStyle={TEXT} />
          <Text font={10} fontWeight="bold" foregroundStyle={TEXT} padding={{ leading: 2 }}>{PROVINCE}</Text>
          <Spacer />
          <Text font={8} foregroundStyle={MUTED} lineLimit={1}>近 30 日 · {DATE} 更新</Text>
        </HStack>

        <HStack spacing={8} padding={{ top: 4 }} frame={{ maxWidth: "infinity", maxHeight: "infinity" }} alignment="top">
          <VStack spacing={0} frame={{ width: 96, maxHeight: "infinity" }} alignment="leading">
            {FUEL_ROWS.map(row => {
              const active = row.code === PREFERRED
              const content = (
                <HStack spacing={4} frame={{ maxWidth: "infinity" }} alignment="center">
                  <VStack
                    spacing={0}
                    frame={{ width: 3, height: active ? 15 : 13 }}
                    background={{ style: COLORS[row.code], shape: { type: "rect", cornerRadius: 2 } }}
                  />
                  <Text font={8} foregroundStyle={active ? TEXT : MUTED} lineLimit={1} minScaleFactor={0.8}>
                    {row.label}
                  </Text>
                  <Spacer />
                  <Text
                    font={active ? 16 : 15}
                    fontWeight="bold"
                    foregroundStyle={TEXT}
                    monospacedDigit
                    lineLimit={1}
                  >
                    {row.price}
                  </Text>
                </HStack>
              )
              if (!active) {
                return (
                  <HStack key={row.code} spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }} alignment="center" padding={{ leading: 4, trailing: 4 }}>
                    {content}
                  </HStack>
                )
              }
              return (
                <VStack
                  key={row.code}
                  spacing={0}
                  frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
                  alignment="center"
                  padding={{ horizontal: 4, vertical: 3 }}
                  background={
                    boxStyle === "fill"
                      ? {
                          style: "rgba(255,255,255,0.10)",
                          shape: { type: "rect", cornerRadius: 7, style: "continuous" },
                        }
                      : undefined
                  }
                  border={
                    boxStyle === "outline"
                      ? { style: COLORS[row.code], width: 1 }
                      : undefined
                  }
                  clipShape={{ type: "rect", cornerRadius: 7, style: "continuous" }}
                >
                  {content}
                </VStack>
              )
            })}
          </VStack>
          <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
            <TrendChart height={96} />
          </VStack>
        </HStack>

        <HStack spacing={4} padding={{ top: 6 }} frame={{ maxWidth: "infinity", alignment: "center" as any }} alignment="center">
          <Image systemName="clock.fill" font={8} foregroundStyle={COLORS["92"]} />
          <Text font={8} fontWeight="semibold" foregroundStyle={SUB} lineLimit={1}>
            12/25 24:00 调价 · 剩 12 天 · 预计上调
          </Text>
        </HStack>
      </VStack>
    </Card>
  )
}

export default function Preview() {
  return (
    <ScrollView>
      <VStack spacing={11} padding={16} alignment="center" frame={{ maxWidth: "infinity" }}>
        <Text font={15} fontWeight="bold">中号小组件 · 方案 1 + 方案 B 描边框</Text>
        <Caption index="B" name="描边框（已选定）" note="虚线日期刻度 + Y 轴刻度" />
        <Variant boxStyle="outline" />
      </VStack>
    </ScrollView>
  )
}
