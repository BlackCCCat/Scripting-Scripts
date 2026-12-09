import { Device, Picker, Text } from "scripting"
import { localize } from "../../utils/localization"

const previewSizes = {
  systemSmall: { title: "小尺寸 (Small)", width: 160, height: 160 },
  systemMedium: { title: "中尺寸 (Medium)", width: 340, height: 160 },
  systemLarge: { title: "大尺寸 (Large)", width: 340, height: 350 },
  systemExtraLargePortrait: { title: "特大尺寸 (Extra Large Portrait)", width: 340, height: 515 },
} as const

export type WidgetPreviewFamily = keyof typeof previewSizes

export function widgetPreviewFrame(family: WidgetPreviewFamily, horizontalMargins: number) {
  const preferred = previewSizes[family]
  const available = Device.sceneBounds?.width ?? Device.screen?.width
  const width = available && available > horizontalMargins
    ? Math.min(preferred.width, available - horizontalMargins)
    : preferred.width
  return { width, height: preferred.height * width / preferred.width }
}

export function WidgetPreviewSizePicker({ value, onChanged, labelsHidden }: {
  value: WidgetPreviewFamily
  onChanged: (family: WidgetPreviewFamily) => void
  labelsHidden?: boolean
}) {
  return (
    <Picker title={localize("小组件尺寸")} systemImage="rectangle.3.group"
      labelsHidden={labelsHidden} pickerStyle="menu" value={value} onChanged={(next: string) => {
        if (Object.hasOwn(previewSizes, next)) onChanged(next as WidgetPreviewFamily)
      }}>
      {Object.entries(previewSizes).map(([family, { title }]) => (
        <Text key={family} tag={family}>{localize(title)}</Text>
      ))}
    </Picker>
  )
}
