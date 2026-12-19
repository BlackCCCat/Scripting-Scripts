import { Picker, Text, Button, HStack } from 'scripting'
import { surface } from '../shared/theme'
import type { useAwake } from '../hooks/useAwake'
type Model = ReturnType<typeof useAwake>
import { DURATIONS } from '../shared/constants'
export default function DurationPicker({
  duration,
  run,
  compact = false,
}: Pick<Model, 'duration' | 'run'> & { compact?: boolean }) {
  return Device.isMac ? (
    <HStack spacing={0} padding={3} background={surface} clipShape="capsule">
      {DURATIONS.map((n) => (
        <Button
          key={n}
          frame={{ minWidth: 0, maxWidth: Infinity }}
          buttonStyle="plain"
          contentShape="rect"
          action={() => {
            void run('duration', false, n)
          }}
        >
          <Text
            font="caption"
            bold
            foregroundStyle={duration === n ? 'white' : 'label'}
            frame={{ minWidth: 0, maxWidth: Infinity, minHeight: compact ? 28 : 36 }}
            background={duration === n ? '#4261BC' : 'rgba(0,0,0,0)'}
            clipShape="capsule"
            contentShape="rect"
          >
            {n === 30 ? '30m' : n ? `${n / 60}h` : '不限'}
          </Text>
        </Button>
      ))}
    </HStack>
  ) : (
    <Picker
      title="时长"
      pickerStyle="segmented"
      value={duration}
      onChanged={(n: number) => run('duration', false, n)}
    >
      {DURATIONS.map((n) => (
        <Text key={n} tag={n}>
          {n === 30 ? '30m' : n ? `${n / 60}h` : '不限'}
        </Text>
      ))}
    </Picker>
  )
}
