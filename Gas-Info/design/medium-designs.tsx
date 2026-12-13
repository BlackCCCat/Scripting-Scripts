import { HStack, Image, ScrollView, Spacer, Text, VStack } from "scripting"

// 中号小组件重新设计方案预览（仅看图，不参与正式运行）
// 尺寸按 iPhone 中号小组件 329x155 还原；数据为示意值。

const CARD_W = 329
const CARD_H = 155
const BG = "#151518"
const ORANGE = "#F08A24"
const TEXT = "white"
const SUB = "rgba(255,255,255,0.68)"
const MUTED = "rgba(255,255,255,0.45)"
const PANEL = "rgba(255,255,255,0.06)"

const PROVINCE = "河南"
const DATE = "12-13"
const P = { "92": "8.02", "95": "8.57", "98": "9.22", "0": "7.67" }
const OTHERS: { label: string; price: string }[] = [
  { label: "92号", price: P["92"] },
  { label: "98号", price: P["98"] },
  { label: "0号柴油", price: P["0"] },
]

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
      <Text font={12} fontWeight="bold" foregroundStyle={ORANGE}>{index}</Text>
      <Text font={12} fontWeight="semibold" foregroundStyle={TEXT}>{name}</Text>
      <Text font={11} foregroundStyle={MUTED} lineLimit={1}>{note}</Text>
    </HStack>
  )
}

function HeaderRow() {
  return (
    <HStack frame={{ maxWidth: "infinity" }} alignment="firstTextBaseline">
      <Image systemName="location.fill" font={11} foregroundStyle={TEXT} />
      <Text font={14} fontWeight="bold" foregroundStyle={TEXT} padding={{ leading: 3 }}>
        {PROVINCE}
      </Text>
      <Spacer />
      <Text font={10} foregroundStyle={MUTED} lineLimit={1}>{DATE} 更新</Text>
    </HStack>
  )
}

/** 方案 A：左主右辅（左大价格，右侧三油品独立面板） */
function VariantA() {
  return (
    <Card>
      <HStack spacing={10} padding={{ horizontal: 14, vertical: 12 }} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <VStack spacing={0} frame={{ width: 138, maxHeight: "infinity" }} alignment="leading">
          <HeaderRow />
          <Text font={11} foregroundStyle={SUB} padding={{ top: 8 }}>95号汽油 · 元/升</Text>
          <HStack alignment="firstTextBaseline" spacing={1}>
            <Text font={16} fontWeight="bold" foregroundStyle={SUB}>¥</Text>
            <Text font={46} fontWeight="bold" foregroundStyle={TEXT} monospacedDigit>{P["95"]}</Text>
          </HStack>
          <Spacer />
          <HStack spacing={5} padding={{ horizontal: 8, vertical: 4 }} background={{ style: "rgba(240,138,36,0.18)", shape: "capsule" }}>
            <Image systemName="clock.fill" font={9} foregroundStyle={ORANGE} />
            <Text font={10} fontWeight="semibold" foregroundStyle={ORANGE} lineLimit={1}>
              12天后调价
            </Text>
          </HStack>
        </VStack>

        <VStack
          spacing={0}
          padding={{ horizontal: 11, vertical: 9 }}
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          background={{ style: PANEL, shape: { type: "rect", cornerRadius: 12, style: "continuous" } }}
        >
          <HStack frame={{ maxWidth: "infinity" }}>
            <Text font={9} fontWeight="semibold" foregroundStyle={MUTED} lineLimit={1}>其他油品</Text>
            <Spacer />
            <Text font={9} fontWeight="semibold" foregroundStyle={ORANGE} lineLimit={1}>预计上调</Text>
          </HStack>
          {OTHERS.map(o => (
            <HStack key={o.label} spacing={0} frame={{ maxWidth: "infinity" }} padding={{ top: 5 }} alignment="firstTextBaseline">
              <Text font={11} foregroundStyle={SUB} lineLimit={1}>{o.label}</Text>
              <Spacer />
              <Text font={18} fontWeight="bold" foregroundStyle={TEXT} monospacedDigit lineLimit={1}>{o.price}</Text>
            </HStack>
          ))}
        </VStack>
      </HStack>
    </Card>
  )
}

/** 方案 B：油品网格（2x2，首选高亮） */
function VariantB() {
  const cells: { label: string; price: string; hot?: boolean }[] = [
    { label: "95号", price: P["95"], hot: true },
    { label: "92号", price: P["92"] },
    { label: "98号", price: P["98"] },
    { label: "0号柴油", price: P["0"] },
  ]
  return (
    <Card>
      <VStack spacing={7} padding={{ horizontal: 13, vertical: 11 }} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <HeaderRow />
        <HStack spacing={7} frame={{ maxWidth: "infinity" }}>
          {cells.slice(0, 2).map(c => (
            <VStack
              key={c.label}
              spacing={1}
              frame={{ width: 147, height: 42 }}
              alignment="center"
              background={{
                style: c.hot ? "rgba(240,138,36,0.20)" : PANEL,
                shape: { type: "rect", cornerRadius: 10, style: "continuous" },
              }}
            >
              <Text font={10} foregroundStyle={c.hot ? ORANGE : MUTED} lineLimit={1}>{c.label}</Text>
              <Text font={21} fontWeight="bold" foregroundStyle={c.hot ? ORANGE : TEXT} monospacedDigit lineLimit={1}>{c.price}</Text>
            </VStack>
          ))}
        </HStack>
        <HStack spacing={7} frame={{ maxWidth: "infinity" }}>
          {cells.slice(2).map(c => (
            <VStack
              key={c.label}
              spacing={1}
              frame={{ width: 147, height: 42 }}
              alignment="center"
              background={{ style: PANEL, shape: { type: "rect", cornerRadius: 10, style: "continuous" } }}
            >
              <Text font={10} foregroundStyle={MUTED} lineLimit={1}>{c.label}</Text>
              <Text font={18} fontWeight="bold" foregroundStyle={TEXT} monospacedDigit lineLimit={1}>{c.price}</Text>
            </VStack>
          ))}
        </HStack>
      </VStack>
    </Card>
  )
}

/** 方案 C：油价牌（左侧橙色价格面板） */
function VariantC() {
  return (
    <Card>
      <HStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <VStack
          spacing={0}
          frame={{ width: 150, maxHeight: "infinity" }}
          padding={{ horizontal: 14, vertical: 12 }}
          background={{ style: ORANGE, shape: { type: "rect", cornerRadius: 0 } } as any}
        >
          <HStack frame={{ maxWidth: "infinity" }}>
            <Image systemName="fuelpump.fill" font={10} foregroundStyle={TEXT} />
            <Text font={13} fontWeight="bold" foregroundStyle={TEXT} padding={{ leading: 4 }}>{PROVINCE}</Text>
            <Spacer />
            <Text font={9} foregroundStyle="rgba(255,255,255,0.85)" lineLimit={1}>{DATE}</Text>
          </HStack>
          <Text font={11} foregroundStyle="rgba(255,255,255,0.88)" padding={{ top: 6 }}>95号汽油</Text>
          <HStack alignment="firstTextBaseline" spacing={1}>
            <Text font={16} fontWeight="bold" foregroundStyle="rgba(255,255,255,0.9)">¥</Text>
            <Text font={44} fontWeight="bold" foregroundStyle={TEXT} monospacedDigit>{P["95"]}</Text>
          </HStack>
          <Spacer />
          <HStack spacing={4} padding={{ horizontal: 8, vertical: 4 }} background={{ style: "rgba(0,0,0,0.20)", shape: "capsule" }}>
            <Image systemName="clock.fill" font={9} foregroundStyle={TEXT} />
            <Text font={10} fontWeight="semibold" foregroundStyle={TEXT} lineLimit={1}>剩 12 天调价</Text>
          </HStack>
        </VStack>

        <VStack spacing={0} padding={{ horizontal: 14, vertical: 12 }} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
          {OTHERS.map(o => (
            <HStack key={o.label} spacing={0} frame={{ maxWidth: "infinity" }} alignment="firstTextBaseline" padding={{ vertical: 5 }}>
              <Text font={12} foregroundStyle={SUB} lineLimit={1}>{o.label}</Text>
              <Spacer />
              <Text font={19} fontWeight="bold" foregroundStyle={TEXT} monospacedDigit lineLimit={1}>{o.price}</Text>
            </HStack>
          ))}
          <Spacer />
          <HStack spacing={4} frame={{ maxWidth: "infinity" }} alignment="center">
            <Image systemName="bell.badge.fill" font={9} foregroundStyle={ORANGE} />
            <Text font={11} fontWeight="semibold" foregroundStyle={SUB} lineLimit={1}>
              12/25 24:00 调价
            </Text>
          </HStack>
        </VStack>
      </HStack>
    </Card>
  )
}

export default function Preview() {
  return (
    <ScrollView>
      <VStack spacing={10} padding={16} alignment="center" frame={{ maxWidth: "infinity" }}>
        <Text font={15} fontWeight="bold">中号小组件 · 3 套重新设计</Text>
        <Caption index="A" name="左主右辅" note="大价格 + 右侧油品面板" />
        <VariantA />
        <Caption index="B" name="油品网格" note="2×2 平铺，首选高亮" />
        <VariantB />
        <Caption index="C" name="油价牌" note="左侧橙色价牌 + 右侧列表" />
        <VariantC />
      </VStack>
    </ScrollView>
  )
}
