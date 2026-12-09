import { RoundedRectangle, VStack } from "scripting"
import type { VirtualNode } from "scripting"

export function WidgetPreviewCard({ width, height, children }: {
  width: number
  height: number
  children: VirtualNode
}) {
  return (
    <VStack
      alignment="leading"
      frame={{ width, height }}
      background={<RoundedRectangle cornerRadius={24} style="continuous" fill="secondarySystemBackground" />}
      clipShape={{ type: "rect", cornerRadius: 24, style: "continuous" }}
    >
      {children}
    </VStack>
  )
}
