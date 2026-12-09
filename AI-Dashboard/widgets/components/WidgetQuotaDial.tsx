import { GeometryReader, PathShape, Text, VStack, ZStack } from "scripting"
import type { Path2D, Size } from "scripting"
import { remainingQuotaColor } from "../../utils/theme"
import { getProgressBarTrackColor } from "../utils"
import { WidgetProgressNumber } from "./WidgetProgressNumber"

const opening = 2 * Math.PI / 3
const startAngle = Math.PI / 2 + opening / 2
const sweep = 2 * Math.PI - opening

function drawDial(path: Path2D, { width }: Size, thickness: number, fraction: number) {
  const radius = (width - thickness) / 2
  if (radius > 0 && fraction > 0) {
    path.addRelativeArc({
      center: { x: width / 2, y: width / 2 },
      radius,
      startAngle,
      delta: sweep * fraction,
    })
  }
}

export function WidgetQuotaDial({ percent, value, title }: { percent: number; value: string; title: string }) {
  const ratio = Math.max(0, Math.min(1, percent / 100))
  const color = remainingQuotaColor(percent)
  return (
    <GeometryReader frame={{ minHeight: 56, maxWidth: "infinity", maxHeight: "infinity" }}>
      {({ size }) => {
        const diameter = Math.max(0, Math.min(size.width, size.height / 0.87))
        const height = diameter * 0.87
        const thickness = Math.max(5, Math.min(11, diameter * 0.085))
        const strokeStyle = { lineWidth: thickness, lineCap: "round" as const }
        return (
          <ZStack frame={{ width: diameter, height }}
            padding={{ horizontal: Math.max(0, (size.width - diameter) / 2), vertical: Math.max(0, (size.height - height) / 2) }}>
            <PathShape draw={(path, shapeSize) => drawDial(path, shapeSize, thickness, 1)}
              stroke={{ shapeStyle: getProgressBarTrackColor(), strokeStyle }} accessibilityHidden={true} />
            {ratio > 0 ? (
              <PathShape draw={(path, shapeSize) => drawDial(path, shapeSize, thickness, ratio)}
                stroke={{ shapeStyle: color, strokeStyle }} accessibilityHidden={true} />
            ) : null}
            <VStack spacing={0} frame={{ width: diameter * 0.68 }} offset={{ x: 0, y: diameter * 0.05 }}>
              <WidgetProgressNumber value={value} color="label" font={Math.min(42, diameter * 0.36)} />
              <Text font={Math.max(8, Math.min(11, diameter * 0.10))} fontWeight="medium"
                foregroundStyle="secondaryLabel" multilineTextAlignment="center" lineLimit={2} minScaleFactor={0.72}>
                {title}
              </Text>
            </VStack>
          </ZStack>
        )
      }}
    </GeometryReader>
  )
}
