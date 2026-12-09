import { Capsule, GeometryReader, PathShape, ZStack } from "scripting"
import type { Path2D, Size } from "scripting"
import { remainingQuotaColor } from "../../utils/theme"
import type { WidgetBarStyle } from "../../utils/widget_progress_style"
import { getProgressBarTrackColor } from "../utils"

const clamp = (fraction: number) => Math.max(0, Math.min(1, fraction))

function drawCells(path: Path2D, { width, height }: Size, fraction: number, pulse: boolean) {
  if (width <= 0 || height <= 0) return
  const count = Math.max(1, Math.min(pulse ? 24 : 14, Math.floor(width / (pulse ? 4 : 7))))
  const step = width / count
  const gap = Math.min(step * (pulse ? 0.5 : 0.25), pulse ? 4 : 2.5)
  const cell = step - gap
  const length = clamp(fraction) * count
  for (let i = 0; i < Math.ceil(length); i += 1) {
    const litWidth = cell * Math.min(1, length - i)
    path.addRoundedRect({
      rect: { x: step * i + gap / 2, y: 0, width: litWidth, height },
      cornerRadius: Math.min(litWidth / 2, height / 2, pulse ? 3 : 2),
    })
  }
}

function drawNeedleBase(path: Path2D, { width, height }: Size) {
  const inset = Math.min(height * 0.28, width / 2)
  const length = width - inset * 2
  if (length <= 0 || height <= 0) return
  path.addRoundedRect({ rect: { x: inset, y: height / 2 - 0.6, width: length, height: 1.2 }, cornerRadius: 0.6 })
  for (let i = 0; i <= 10; i += 1) {
    path.addRect({ x: inset + length * i / 10 - 0.4, y: height * 0.8, width: 0.8, height: height * 0.2 })
  }
}

function drawNeedleFill(path: Path2D, { width, height }: Size, fraction: number) {
  if (height <= 0 || width <= 0) return
  const radius = Math.min(height * 0.28, width / 2)
  const x = radius + (width - radius * 2) * fraction
  const y = height / 2
  if (fraction > 0) path.addRect({ x: radius, y: y - 0.65, width: x - radius, height: 1.3 })
  path.addEllipse({ x: x - radius, y: y - radius, width: radius * 2, height: radius * 2 })
}

export function WidgetProgressTrack({ percent, height, style = "capsule" }: {
  percent: number
  height: number
  style?: WidgetBarStyle
}) {
  const fraction = clamp(percent / 100)
  const track = getProgressBarTrackColor()
  const color = remainingQuotaColor(percent)
  return (
    <GeometryReader frame={{ height }} accessibilityHidden={true}>
      {({ size }) => {
        const width = size.width
        if (style === "capsule") {
          const fillWidth = fraction > 0 ? Math.min(width, Math.max(height, width * fraction)) : 0
          return (
            <ZStack alignment="leading" frame={{ width, height }}>
              <Capsule fill={track} />
              {fillWidth > 0 ? <Capsule fill={color} frame={{ width: fillWidth, height }} /> : null}
            </ZStack>
          )
        }

        if (style === "needle") {
          return (
            <ZStack frame={{ width, height }}>
              <PathShape fill={track} draw={drawNeedleBase} />
              <PathShape fill={color} draw={(path, size) => drawNeedleFill(path, size, fraction)} />
            </ZStack>
          )
        }

        const pulse = style === "pulse"
        return (
          <ZStack frame={{ width, height }}>
            <PathShape fill={track} draw={(path, size) => drawCells(path, size, 1, pulse)} />
            {fraction > 0 ? (
              <PathShape fill={color} draw={(path, size) => drawCells(path, size, fraction, pulse)} />
            ) : null}
          </ZStack>
        )
      }}
    </GeometryReader>
  )
}
