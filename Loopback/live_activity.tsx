import * as Scripting from "scripting"

const { HStack, Image, LiveActivity, LiveActivityUI, LiveActivityUIExpandedCenter, Text, VStack } = Scripting

export const pairingActivityName = "LoopbackPairing"
export type PairingActivityState = { title: string; pin: string }

const builder: Scripting.LiveActivityUIBuilder<PairingActivityState> = ({title, pin}) => (
  <LiveActivityUI
    content={<HStack spacing={10} padding={16}>
      <Image systemName="link" foregroundStyle="systemBlue" />
      <Text font="headline">{title}</Text>
    </HStack>}
    small={<Text lineLimit={1}>{title}</Text>}
    minimal={<Image systemName="link" />}
    compactLeading={<Image systemName="link" />}
    compactTrailing={<Text font="caption" fontWeight="semibold" monospacedDigit lineLimit={1}>{pin}</Text>}>
    <LiveActivityUIExpandedCenter>
      <VStack spacing={4}>
        <Text font="caption">{title}</Text>
        <Text font="largeTitle" fontWeight="semibold" monospacedDigit>{pin}</Text>
      </VStack>
    </LiveActivityUIExpandedCenter>
  </LiveActivityUI>
)

export const createPairingActivity = LiveActivity?.register?.(pairingActivityName, builder)
