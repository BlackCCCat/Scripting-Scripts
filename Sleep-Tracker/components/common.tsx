import {
  Button, Capsule, Circle, HStack, Image, NavigationStack, ProgressView,
  Rectangle, ScrollView, Spacer, Text, VStack, ZStack, type Color, type DynamicShapeStyle,
} from "scripting"
import { chargeColor, palette, scoreLabel } from "../theme"
import { clamp, formatHoursMinutes } from "../utils"
import { Landscape } from "./Artwork"

const leading = { maxWidth: "infinity", alignment: "leading" } as const
const cardShape = { type: "rect", cornerRadius: 25 } as const
const glass = Number.parseInt(Device.systemVersion, 10) >= 26
type Content = JSX.Element | (JSX.Element | null)[]

export function SleepPage(props: { title: string; trailing?: JSX.Element; children: Content }) {
  return (
    <NavigationStack>
      <ScrollView
        navigationTitle={props.title}
        navigationBarTitleDisplayMode="large"
        toolbar={props.trailing ? { topBarTrailing: props.trailing } : undefined}
        background={
          <Rectangle fill={palette.page} ignoresSafeArea={{ regions: "container" }} allowsHitTesting={false} />
        }
      >
        <VStack spacing={14} padding={{ horizontal: 16, top: 6, bottom: 24 }} frame={leading}>
          {props.children}
        </VStack>
      </ScrollView>
    </NavigationStack>
  )
}

export function SoftCard(props: { title?: string; symbol?: string; trailing?: JSX.Element; children: Content }) {
  return (
    <VStack
      spacing={12}
      padding={17}
      frame={leading}
      {...(glass ? { glassEffect: cardShape } : { background: { style: palette.card, shape: cardShape } })}
    >
      {props.title ? (
        <HStack spacing={8} frame={leading}>
          {props.symbol ? <Image systemName={props.symbol} foregroundStyle={palette.link} /> : null}
          <Text font={18} fontWeight="semibold" lineLimit={1}>{props.title}</Text>
          <Spacer minLength={2} />
          {props.trailing ?? null}
        </HStack>
      ) : null}
      {props.children}
    </VStack>
  )
}

export function ScenicCard(props: {
  scene: "night" | "tide" | "dawn"
  title: string
  symbol: string
  children: JSX.Element
  footer: JSX.Element
}) {
  return (
    <VStack
      alignment="leading"
      spacing={13}
      padding={20}
      frame={{ ...leading, minHeight: 190 }}
      foregroundStyle="white"
      background={
        <Rectangle
          fill={{
            stops: [
              { color: "clear", location: 0.4 },
              { color: "rgba(4,14,42,0.18)", location: 0.68 },
              { color: "rgba(4,14,42,0.65)", location: 1 },
            ],
            startPoint: "top", endPoint: "bottom",
          }}
          background={{
            content: <Landscape scene={props.scene} />,
            alignment: props.scene === "dawn" ? "trailing" : "center",
          }}
          allowsHitTesting={false}
          accessibilityHidden
        />
      }
      clipShape={cardShape}
    >
      <HStack spacing={7} frame={leading}>
        <Image systemName={props.symbol} font={15} accessibilityHidden />
        <Text font="headline" lineLimit={1} minScaleFactor={0.8}>{props.title}</Text>
      </HStack>
      {props.children}
      <VStack spacing={0} frame={{ maxWidth: "infinity", minHeight: 36, alignment: "bottomLeading" }}>
        {props.footer}
      </VStack>
    </VStack>
  )
}

export function ScoreHero(props: {
  score: number | null
  average?: boolean
  left: string
  right: string
}) {
  const tone = chargeColor(props.score)
  return (
    <ScenicCard
      scene={props.average ? "tide" : "night"}
      title={props.average ? "平均睡眠充能" : "睡眠充能"}
      symbol={props.average ? "chart.line.uptrend.xyaxis" : "bolt.fill"}
      footer={
        <VStack spacing={12}>
          <ProgressView value={clamp((props.score ?? 0) / 100, 0, 1)} total={1} progressViewStyle="linear"
            tint={tone} scaleEffect={{ x: 1, y: 1.5 }} />
          <HStack spacing={6} font={14} fontWeight="medium" frame={leading}>
            {props.average ? null : <Image systemName="moon.fill" />}
            <Text lineLimit={1} minScaleFactor={0.7}>{props.left}</Text>
            <Spacer minLength={4} />
            {props.average ? null : <Image systemName="sunrise.fill" foregroundStyle="#FFCE80" />}
            <Text lineLimit={1} minScaleFactor={0.7}>{props.right}</Text>
          </HStack>
        </VStack>
      }
    >
      <HStack spacing={10} frame={leading}>
        <Text font={54} fontDesign="rounded" fontWeight="semibold" lineLimit={1} minScaleFactor={0.7} foregroundStyle={tone}>
          {props.score == null ? "--" : props.score + "%"}
        </Text>
        <Text font={13} fontWeight="medium" lineLimit={1} minScaleFactor={0.75} foregroundStyle={tone}
          padding={{ horizontal: 10, vertical: 5 }}
          background={{ style: "rgba(5,17,45,0.52)", shape: "capsule" }}>
          {scoreLabel(props.score)}
        </Text>
      </HStack>
    </ScenicCard>
  )
}

export function MetricTile(props: {
  label: string
  value: string
  tone?: Color | DynamicShapeStyle
  hint?: string
  progress?: number
  progressTone?: Color
  size?: number
}) {
  return (
    <VStack spacing={5} frame={leading}>
      <Text font="subheadline" foregroundStyle={palette.mutedInk} frame={leading}>{props.label}</Text>
      <Text
        font={props.size ?? 24} fontWeight="semibold"
        lineLimit={1}
        minScaleFactor={0.65}
        foregroundStyle={props.tone ?? palette.ink}
        frame={leading}
      >
        {props.value}
      </Text>
      {props.hint ? (
        <HStack spacing={7} frame={leading}>
          {props.progress != null ? (
            <ProgressView value={clamp(props.progress, 0, 1)} total={1} progressViewStyle="linear" tint={props.progressTone} />
          ) : null}
          <Text font="caption" lineLimit={1} minScaleFactor={0.75} foregroundStyle={props.progressTone ?? palette.mutedInk}>
            {props.hint}
          </Text>
        </HStack>
      ) : null}
    </VStack>
  )
}

export function StageRows(props: {
  rows: { label: string; minutes: number | null; ratio: number; tone: Color }[]
}) {
  return (
    <VStack spacing={10}>
      {props.rows.map((row) => (
        <HStack key={row.label} spacing={8} frame={leading}>
          <ZStack frame={{ height: 28 }} background={{ style: palette.cardSoft, shape: "capsule" }}>
            <Capsule fill={row.tone} opacity={0.34}
              scaleEffect={{ x: clamp(row.ratio, 0, 1), y: 1, anchor: "leading" }} />
            <HStack spacing={7} padding={{ horizontal: 10 }} font={13} fontWeight="medium">
              <Circle fill={row.tone} frame={{ width: 7, height: 7 }} />
              <Text>{row.label}</Text>
              <Spacer minLength={1} />
              <Text lineLimit={1} minScaleFactor={0.7}>{formatHoursMinutes(row.minutes)}</Text>
            </HStack>
          </ZStack>
          <Text font="subheadline" lineLimit={1} minScaleFactor={0.7} frame={{ width: 46, alignment: "trailing" }}>
            {row.minutes == null ? "--" : Math.round(row.ratio * 100) + "%"}
          </Text>
        </HStack>
      ))}
      <Text font="caption" foregroundStyle={palette.mutedInk} frame={leading}>恢复性睡眠为眼动和深度睡眠之和</Text>
    </VStack>
  )
}

export function DatePill(props: {
  id: string
  labelTop: string
  labelBottom: string
  selected: boolean
  onPress: () => void
}) {
  return (
    <Button key={props.id} buttonStyle="plain" action={props.onPress}>
      <VStack
        spacing={4}
        frame={{ height: 59 }}
        containerRelativeFrame={{ axes: "horizontal", count: 7, span: 1, spacing: 4 }}
        contentShape="rect"
        foregroundStyle={props.selected ? { light: "white", dark: "#0C213E" } : palette.ink}
        background={
          <Capsule fill={palette.link} opacity={props.selected ? 1 : 0}
            scaleEffect={props.selected ? 1 : 0.9} allowsHitTesting={false} />
        }
      >
        <Text font="caption">{props.labelTop}</Text>
        <Text font="headline">{props.labelBottom}</Text>
      </VStack>
    </Button>
  )
}
