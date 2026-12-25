import { Capsule, Spacer, VStack } from "scripting"
import { palette } from "../theme"
import { clamp } from "../utils"

export function SleepRange(props: {
  start: number | null
  end: number | null
  height: number
  width: number
  monochrome?: boolean
}) {
  // The vertical axis covers 22:00 through 10:00 the following morning.
  const y = (time: number) => clamp((time - 1320) / 720, 0, 1) * props.height
  const top = Math.min(y(props.start ?? 1320), props.height - 4)
  const height = Math.max(4, y(props.end ?? 1320) - top)
  return (
    <VStack spacing={0} frame={{ width: props.width, height: props.height }}>
      {props.start != null && props.end != null ? (
        <Capsule
          fill={props.monochrome ? "label" : {
            colors: [palette.sleepDeep, palette.sleepCore, palette.sleepREM], startPoint: "top", endPoint: "bottom",
          }}
          frame={{ width: props.width, height }}
          padding={{ top }}
        />
      ) : null}
      <Spacer minLength={0} />
    </VStack>
  )
}
