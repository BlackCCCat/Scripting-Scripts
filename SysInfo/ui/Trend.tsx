import { Canvas, Text } from "scripting"
import type { Metric, Point } from "../metrics"
import type { Card } from "./cards"

// Draw both series in one native canvas per tile. No timeline or animation loop.
export function Trend({
  card,
  history,
  seconds = 60,
  large = false,
}: {
  card: Card
  history: Point[]
  seconds?: number
  large?: boolean
}) {
  const end = history[history.length - 1]?.time ?? 0
  const height = large ? 110 : 33
  const recent = history.filter((point) => end - point.time <= seconds)
  const series = (metric?: Metric) =>
    metric
      ? recent.flatMap((point) => {
          const value = point[metric]
          return value == null ? [] : [{ time: point.time, value }]
        })
      : []
  const primary = series(card.chart)
  const second = series(card.secondary)
  if (primary.length < 2) {
    return (
      <Text font="caption" foregroundStyle="secondaryLabel" frame={{ height }}>
        {history.length < 3 ? "等待采样" : "暂无趋势数据"}
      </Text>
    )
  }
  const peak = Math.max(0.01, ...primary.map((v) => v.value), ...second.map((v) => v.value))
  const span = large ? seconds : Math.max(0.1, end - primary[0].time)
  return (
    <Canvas
      opaque={false}
      frame={{ height }}
      allowsHitTesting={false}
      draw={(ctx, { width, height }) => {
        const x = (time: number) => Math.max(0, 1 - (end - time) / span) * width
        const y = (value: number) => height - 2 - ((height - 5) * value) / peak
        const trace = (data: typeof primary, color: string, area: boolean) => {
          if (data.length < 2) return
          ctx.beginPath()
          ctx.moveTo(x(data[0].time), y(data[0].value))
          for (let i = 1; i < data.length; i++) ctx.lineTo(x(data[i].time), y(data[i].value))
          ctx.lineWidth = large ? 2 : 1.5
          ctx.lineJoin = "round"
          ctx.strokeStyle = color
          ctx.stroke()
          if (area) {
            ctx.lineTo(x(data[data.length - 1].time), height)
            ctx.lineTo(x(data[0].time), height)
            ctx.closePath()
            const gradient = ctx.createLinearGradient(0, 0, 0, height)
            gradient.addColorStop(0, color)
            gradient.addColorStop(1, "clear")
            ctx.fillStyle = gradient
            ctx.globalAlpha = 0.25
            ctx.fill()
            ctx.globalAlpha = 1
          }
        }
        if (large) {
          ctx.strokeStyle = "separator"
          ctx.lineWidth = 0.5
          ctx.setLineDash([3, 4])
          for (let i = 1; i <= 4; i++) {
            ctx.beginPath()
            ctx.moveTo(0, (i * height) / 4)
            ctx.lineTo(width, (i * height) / 4)
            ctx.stroke()
          }
          ctx.setLineDash([])
        }
        trace(primary, card.color, true)
        trace(second, "systemBlue", false)
      }}
    />
  )
}
