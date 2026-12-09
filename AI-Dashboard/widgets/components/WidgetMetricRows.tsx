import { GeometryReader, VStack } from "scripting"
import type { VirtualNode } from "scripting"

export function WidgetMetricRows<T extends { id: string }>({ items, renderRow }: {
  items: readonly T[]
  renderRow: (item: T, height: number) => VirtualNode
}) {
  return (
    <GeometryReader frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      {({ size }) => {
        const rowHeight = size.height / items.length
        return (
          <VStack alignment="leading" spacing={0}>
            {items.map((item) => (
              <VStack key={item.id} alignment="leading" frame={{ width: size.width, height: rowHeight, alignment: "leading" }}>
                {renderRow(item, rowHeight)}
              </VStack>
            ))}
          </VStack>
        )
      }}
    </GeometryReader>
  )
}

export function fitWidgetQuotaRow(height: number, preferredFont: number, preferredBarHeight: number, preferredSpacing: number) {
  const spacing = Math.min(preferredSpacing, Math.max(1, Math.floor(height / 8) - 1))
  const font = Math.min(preferredFont, Math.max(8, Math.floor((height - spacing - 5) / 1.2)))
  const barHeight = Math.min(preferredBarHeight, Math.max(2, height - Math.ceil(font * 1.2) - spacing - 2))
  return { spacing, font, barHeight }
}
