import { Image, Script } from "scripting"
import { bedtimeIcon } from "../theme"

export function Landscape({ scene }: { scene: "night" | "tide" | "dawn" | "score" }) {
  return (
    <Image
      filePath={`${Script.directory}/assets/${scene}.png`}
      resizable
      scaleToFill={scene === "score" ? undefined : true}
      allowsHitTesting={false}
      accessibilityHidden
    />
  )
}

export function Moonlet(props: { minutes: number | null; size?: number; monochrome?: boolean }) {
  const index = bedtimeIcon(props.minutes)
  const line = props.monochrome && index !== 5
  const name = `${line ? "line" : "moon"}-${index}.png`
  return (
    <Image
      filePath={`${Script.directory}/assets/${name}`}
      renderingMode={line ? "template" : "original"}
      resizable
      scaleToFit
      frame={props.size == null ? { maxWidth: "infinity", maxHeight: "infinity" } : { width: props.size, height: props.size }}
      accessibilityLabel={["好梦", "放松", "困了", "疲惫", "熬夜", "暂无记录"][index]}
    />
  )
}
