import { Button, HStack, Image, Slider, Text } from "scripting"
import type { Sound } from "../shared/types"

type Props = Sound & {
  title: string
  compact: boolean
  muteDisabled?: boolean
  toggle: () => void
  adjust: (value: number) => void
}

export function VolumeControls({title, compact, muteDisabled, level, muted, toggle, adjust}: Props) {
  const speaker = muted ? "speaker.slash.fill" : !level ? "speaker.fill"
    : level < 34 ? "speaker.wave.1.fill" : level < 67 ? "speaker.wave.2.fill" : "speaker.wave.3.fill"
  const action = (muted ? "取消静音 " : "静音 ") + title
  return <HStack spacing={8}>
    <Button disabled={muteDisabled} buttonStyle="plain" action={toggle} accessibilityLabel={action} help={action}>
      <Image systemName={speaker} font={15} frame={{width: compact ? 28 : 34, height: 26}}
        foregroundStyle={muted ? "systemOrange" : "label"} />
    </Button>
    <Slider min={0} max={100} value={level} ticks={[]} labelsHidden label={<Text>{title}</Text>}
      tint={muted ? "systemGray" : "accentColor"}
      onChanged={adjust} accessibilityLabel={title + " 音量"} accessibilityValue={level + "%"} />
    <Text monospacedDigit font={compact ? 13 : 15} fontWeight="medium"
      foregroundStyle={muted ? "secondaryLabel" : "label"}
      frame={{width: 48, alignment: "trailing"}}>{level + "%"}</Text>
  </HStack>
}
