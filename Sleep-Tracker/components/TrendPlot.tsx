import { HStack, ScrollView, Text, VStack } from "scripting"
import { palette } from "../theme"

export const plotHeight = 132

export function TrendPlot(props: {
  name: string
  columns: { key: string; label: string }[]
  axis: string[]
  anchor: { x: number; y: number }
  scrollWidth?: number
  children: JSX.Element
}) {
  const tickHeight = 18
  const gap = 7
  const labelHeight = 16
  const inset = tickHeight / 2
  const height = inset + plotHeight + gap + labelHeight
  // The plot and its labels share one width. Only long periods need extra scrollable space.
  const content = (
    <VStack spacing={gap} padding={{ top: inset }}
      frame={props.scrollWidth ? { width: props.scrollWidth } : { maxWidth: "infinity" }} scrollTargetLayout>
      {props.children}
      <HStack spacing={0} frame={{ height: labelHeight }}>
        {props.columns.map(item => (
          <Text key={item.key} font={11} lineLimit={1} minScaleFactor={0.75}
            foregroundStyle={palette.mutedInk} frame={{ maxWidth: "infinity" }}>
            {item.label}
          </Text>
        ))}
      </HStack>
    </VStack>
  )
  return (
    <HStack alignment="top" spacing={6} frame={{ height }}>
      <VStack spacing={plotHeight / (props.axis.length - 1) - tickHeight}>
        {props.axis.map((label, index) => (
          <Text key={index} font={11} lineLimit={1} minScaleFactor={0.7} foregroundStyle={palette.mutedInk}
            frame={{ width: 34, height: tickHeight, alignment: "trailing" }}>
            {label}
          </Text>
        ))}
      </VStack>
      {props.scrollWidth ? (
        <ScrollView key={props.name} axes="horizontal" scrollIndicator="hidden"
          defaultScrollAnchor={props.anchor} scrollTargetBehavior="viewAligned" frame={{ height }}>
          {content}
        </ScrollView>
      ) : content}
    </HStack>
  )
}
