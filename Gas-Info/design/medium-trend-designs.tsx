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

// 中号小组件新方案：左侧四个油价，右侧四色趋势折线图
// 仅用于看设计稿，不参与正式运行；尺寸按 329x155 还原。

const CARD_W = 329
const CARD_H = 155
const BG = "#121215"
const PANEL = "rgba(255,255,255,0.05)"
const TEXT = "white"
const SUB = "rgba(255,255,255,0.62)"
const MUTED = "rgba(255,255,255,0.38)"

const PROVINCE = "河南"
const DATE = "12-13"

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

// 示意历史数据（三个调价点），四色区分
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

function TrendChart({ height, showAxis }: { height: number; showAxis?: boolean }) {
  const chart = (
    <Chart
      chartXAxis="hidden"
      chartYAxis={
        showAxis
          ? {
              values: { type: "stride", by: 0.5 },
              valueLabel: { format: "number" },
              gridLine: false,
              tick: false,
            }
          : "hidden"
      }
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

  if (!showAxis) {
    return chart
  }

  return (
    <VStack spacing={2} frame={{ maxWidth: "infinity" }}>
      {chart}
      <HStack spacing={0} padding={{ leading: 28 }} frame={{ maxWidth: "infinity" }}>
        <Text font={7} foregroundStyle={MUTED} lineLimit={1}>{LABELS[0]}</Text>
        <Spacer />
        <Text font={7} foregroundStyle={MUTED} lineLimit={1}>{LABELS[LABELS.length - 1]}</Text>
      </HStack>
    </VStack>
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

/** 方案 1：左侧四行油价，右侧满高折线图，底部调价文字 */
function Variant1() {
  return (
    <Card>
      <VStack spacing={0} padding={{ horizontal: 12, vertical: 9 }} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <HStack frame={{ maxWidth: "infinity" }}>
          <Image systemName="location.fill" font={8} foregroundStyle={TEXT} />
          <Text font={10} fontWeight="bold" foregroundStyle={TEXT} padding={{ leading: 2 }}>{PROVINCE}</Text>
          <Spacer />
          <Text font={8} foregroundStyle={MUTED} lineLimit={1}>近 30 日 · {DATE} 更新</Text>
        </HStack>

        <HStack spacing={6} padding={{ top: 3 }} frame={{ maxWidth: "infinity" }}>
          <VStack spacing={0} frame={{ width: 88 }} alignment="leading">
            {FUEL_ROWS.map(row => (
              <HStack key={row.code} spacing={4} frame={{ maxWidth: "infinity" }} alignment="center" padding={{ top: 4 }}>
                <VStack spacing={0} frame={{ width: 3, height: 13 }} background={{ style: COLORS[row.code], shape: { type: "rect", cornerRadius: 2 } }} />
                <Text font={8} foregroundStyle={MUTED} lineLimit={1}>{row.label}</Text>
                <Spacer />
                <Text font={15} fontWeight="bold" foregroundStyle={TEXT} monospacedDigit lineLimit={1}>{row.price}</Text>
              </HStack>
            ))}
          </VStack>
          <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
            <TrendChart height={86} showAxis />
          </VStack>
        </HStack>

        <Spacer />
        <HStack spacing={4} frame={{ maxWidth: "infinity", alignment: "center" as any }} alignment="center">
          <Image systemName="clock.fill" font={8} foregroundStyle={COLORS["92"]} />
          <Text font={8} fontWeight="semibold" foregroundStyle={SUB} lineLimit={1}>
            12/25 24:00 调价 · 剩 12 天 · 预计上调
          </Text>
        </HStack>
      </VStack>
    </Card>
  )
}

/** 方案 2：左侧油价做成竖排价签，右侧折线 + 底部四色图例 */
function Variant2() {
  return (
    <Card>
      <VStack spacing={0} padding={{ horizontal: 13, vertical: 10 }} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <HStack frame={{ maxWidth: "infinity" }}>
          <Image systemName="location.fill" font={9} foregroundStyle={TEXT} />
          <Text font={11} fontWeight="bold" foregroundStyle={TEXT} padding={{ leading: 2 }}>{PROVINCE}</Text>
          <Spacer />
          <Text font={9} foregroundStyle={MUTED} lineLimit={1}>近 30 日 · {DATE} 更新</Text>
        </HStack>
        <HStack spacing={10} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
          <VStack spacing={0} frame={{ width: 92, maxHeight: "infinity" }} alignment="leading">
            {FUEL_ROWS.map((row, i) => (
              <VStack key={row.code} spacing={0} frame={{ maxWidth: "infinity" }} padding={{ top: i === 0 ? 4 : 6 }}>
                <HStack spacing={4} frame={{ maxWidth: "infinity" }} alignment="firstTextBaseline">
                  <Text font={9} fontWeight="semibold" foregroundStyle={COLORS[row.code]} lineLimit={1}>{row.label}</Text>
                  <Spacer />
                  <Text font={16} fontWeight="bold" foregroundStyle={TEXT} monospacedDigit lineLimit={1}>{row.price}</Text>
                </HStack>
              </VStack>
            ))}
          </VStack>
          <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
            <TrendChart height={96} />
          </VStack>
        </HStack>
      </VStack>
    </Card>
  )
}

/** 方案 3：左油价 + 右折线，底部一条细信息栏（调价倒计时） */
function Variant3() {
  return (
    <Card>
      <VStack spacing={0} padding={{ horizontal: 13, vertical: 10 }} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <HStack frame={{ maxWidth: "infinity" }}>
          <Image systemName="location.fill" font={9} foregroundStyle={TEXT} />
          <Text font={11} fontWeight="bold" foregroundStyle={TEXT} padding={{ leading: 2 }}>{PROVINCE}</Text>
          <Spacer />
          <VStack spacing={0} frame={{ width: 5, height: 5 }} background={{ style: COLORS["95"], shape: "circle" }} />
          <Text font={9} foregroundStyle={MUTED} padding={{ leading: 3 }} lineLimit={1}>预计上调</Text>
        </HStack>

        <HStack spacing={9} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
          <VStack spacing={0} frame={{ width: 100, maxHeight: "infinity" }} alignment="leading">
            {FUEL_ROWS.map(row => (
              <HStack key={row.code} spacing={0} frame={{ maxWidth: "infinity" }} alignment="firstTextBaseline" padding={{ top: 3 }}>
                <Text font={9} fontWeight="semibold" foregroundStyle={COLORS[row.code]} lineLimit={1}>{row.label}</Text>
                <Spacer />
                <Text font={17} fontWeight="bold" foregroundStyle={TEXT} monospacedDigit lineLimit={1}>{row.price}</Text>
              </HStack>
            ))}
          </VStack>
          <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
            <TrendChart height={82} />
          </VStack>
        </HStack>

        <HStack spacing={5} frame={{ maxWidth: "infinity" }} alignment="center" padding={{ top: 2 }}>
          <Image systemName="clock.fill" font={8} foregroundStyle={COLORS["92"]} />
          <Text font={9} fontWeight="semibold" foregroundStyle={SUB} lineLimit={1}>
            12/25 24:00 调价 · 剩 12 天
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
        <Text font={15} fontWeight="bold">中号小组件 · 方案 1（含底部调价）</Text>
        <Caption index="1" name="左四行右满图" note="底部调价文字说明" />
        <Variant1 />
        <Caption index="2" name="彩色标签价目" note="油品名用对应颜色" />
        <Variant2 />
        <Caption index="3" name="带调价倒计时" note="底部细信息栏" />
        <Variant3 />
      </VStack>
    </ScrollView>
  )
}
