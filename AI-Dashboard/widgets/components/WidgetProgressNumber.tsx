import { PathShape, Text, ZStack } from "scripting"
import type { Color, Path2D, Size } from "scripting"
import type { WidgetBarStyle } from "../../utils/widget_progress_style"

const digitSegments: Readonly<Record<string, readonly number[]>> = {
  "0": [0, 1, 2, 4, 5, 6], "1": [2, 5], "2": [0, 2, 3, 4, 6], "3": [0, 2, 3, 5, 6],
  "4": [1, 2, 3, 5], "5": [0, 1, 3, 5, 6], "6": [0, 1, 3, 4, 5, 6], "7": [0, 2, 5],
  "8": [0, 1, 2, 3, 4, 5, 6], "9": [0, 1, 2, 3, 5, 6],
}

// Segments in a 0.62 × 1 unit glyph. Keep the counter legible at list-row sizes.
const segmentRects = [
  [0.10, 0, 0.42, 0.10], [0, 0.09, 0.11, 0.40], [0.51, 0.09, 0.11, 0.40],
  [0.10, 0.45, 0.42, 0.10], [0, 0.51, 0.11, 0.40], [0.51, 0.51, 0.11, 0.40],
  [0.10, 0.90, 0.42, 0.10],
] as const
const glyphAdvance = 0.72

function drawDigits(path: Path2D, size: Size, digits: string) {
  const glyphWidth = (digits.length + 1) * glyphAdvance - 0.10
  const scale = Math.min(size.height, size.width / glyphWidth)
  if (scale <= 0) return
  const left = (size.width - glyphWidth * scale) / 2
  const top = (size.height - scale) / 2
  for (let i = 0; i < digits.length; i += 1) {
    const x = left + scale * i * glyphAdvance
    for (const segment of digitSegments[digits[i]]) {
      const [dx, dy, w, h] = segmentRects[segment]
      path.addRoundedRect({
        rect: { x: x + dx * scale, y: top + dy * scale, width: w * scale, height: h * scale },
        cornerRadius: scale * 0.035,
      })
    }
  }

  const x = left + scale * digits.length * glyphAdvance
  const point = (dx: number, dy: number) => ({ x: x + dx * scale, y: top + dy * scale })
  path.move(point(0.47, 0.09)).addLine(point(0.58, 0.09))
    .addLine(point(0.15, 0.91)).addLine(point(0.04, 0.91)).closeSubpath()
  const dot = scale * 0.17
  path.addEllipse({ ...point(0.03, 0.18), width: dot, height: dot })
  path.addEllipse({ ...point(0.41, 0.65), width: dot, height: dot })
}

export function WidgetProgressNumber({ value, font, color, style = "capsule", inList = false }: {
  value: string
  font: number
  color: Color
  style?: WidgetBarStyle
  inList?: boolean
}) {
  const digits = style === "pulse" ? /^(\d{1,3})%$/.exec(value)?.[1] : undefined
  const height = font * 0.82
  const number = digits ? (
    <PathShape fill={color} draw={(path, size) => drawDigits(path, size, digits)}
      frame={{ minWidth: height, idealWidth: (digits.length + 1) * glyphAdvance * height,
        maxWidth: (digits.length + 1) * glyphAdvance * height, minHeight: height, maxHeight: height }}
      padding={{ vertical: font * 0.09 }}
      accessibilityElement={true} accessibilityLabel={value} layoutPriority={1} />
  ) : (
    <Text font={font} foregroundStyle={color} lineLimit={1} minScaleFactor={0.55} layoutPriority={1}
      fontWeight={style === "needle" ? "light" : style === "segmented" ? "bold" : "heavy"}
      fontDesign={style === "capsule" ? "rounded" : style === "segmented" || style === "pulse" ? "monospaced" : "default"}
      fontWidth={style === "needle" || style === "segmented" ? "condensed" : undefined}
      monospacedDigit={true}>
      {value}
    </Text>
  )
  if (!inList) return number

  // Text and path glyphs have different intrinsic sizes. Reserve the same space for every percentage.
  return (
    <ZStack alignment="trailing" layoutPriority={1} frame={{ width: Math.ceil(font * 3), height: Math.ceil(font * 1.2) }}>
      {number}
    </ZStack>
  )
}
