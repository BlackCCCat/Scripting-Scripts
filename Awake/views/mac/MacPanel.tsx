import CloudControl from '../../components/CloudControl'
import SleepSources from '../../components/SleepSources'
import {
  ScrollView,
  Text,
  HStack,
  VStack,
  Spacer,
  Image,
  Button,
  Divider,
} from 'scripting'
import StatusCard from '../../components/StatusCard'
import DurationPicker from '../../components/DurationPicker'
import LidControl from '../../components/LidControl'
import { useAwake } from '../../hooks/useAwake'
import { Row } from '../../components/LidControl'
import { surface, round } from '../../shared/theme'
import type { State } from '../../shared/types'
export default function MacPanel({
  initial,
  changed,
  compact = false,
}: {
  initial?: State | null
  changed?: (data: State) => void
  compact?: boolean
}) {
  const model = useAwake(changed, initial)
  const { pairInfo, s, busy, err, active, duration, run } = model
  const gap = compact ? 10 : 16
  return (
    <ScrollView>
      <VStack spacing={gap} padding={compact ? 13 : 18} frame={{ maxWidth: 510 }}>
        <HStack spacing={14}>
          <Text font={compact ? 'headline' : 'title2'} bold>
            Awake
          </Text>
          <Spacer />
          {busy ? (
            <Text font="caption" foregroundStyle="secondaryLabel">
              {busy === 'install' ? '等待系统授权…' : '同步中…'}
            </Text>
          ) : null}
          {
            <Button
              buttonStyle="plain"
              accessibilityLabel="刷新"
              disabled={!!busy}
              action={() => run()}
            >
              <Image
                systemName="arrow.clockwise"
                frame={{ width: 30, height: 30 }}
                background={surface}
                clipShape="circle"
              />
            </Button>
          }
        </HStack>
        <StatusCard pair={pairInfo} small={compact} s={s} setup={false} />
        {!s ? (
          <Text font="caption" foregroundStyle="secondaryLabel">
            {busy ? '合盖组件 · 检查中…' : '合盖组件 · 状态未知，请刷新'}
          </Text>
        ) : null}
        {err ? (
          <Text font="caption" foregroundStyle="orange">
            {err}
          </Text>
        ) : null}
        {s ? (
          <VStack spacing={gap} disabled={!!busy}>
            <VStack spacing={gap} padding={16} background={surface} clipShape={round}>
              <Row
                title="保持唤醒"
                icon="cup.and.saucer.fill"
                value={active}
                onChanged={(v) => run(v ? 'idle' : 'stop')}
              />
              <Divider />
              <Row
                title="屏幕常亮"
                icon="sun.max.fill"
                value={s.mode === 'screen'}
                onChanged={(v) => run(v ? 'screen' : 'idle', active)}
              />
              <HStack>
                <Text font="caption" foregroundStyle="secondaryLabel">
                  {s.timer ? '下次开启时长' : '唤醒与合盖时长'}
                </Text>
                <Spacer />
                <Image systemName="timer" foregroundStyle="secondaryLabel" />
              </HStack>
              <DurationPicker duration={duration} run={run} compact={compact} />
            </VStack>
            <LidControl model={model} />
            <SleepSources sources={s.sources} host={s.host} />

            {!compact ? (
              <Text font="caption" foregroundStyle="secondaryLabel">
                电池供电且电量 ≤ 15% 时自动结束普通会话。
              </Text>
            ) : null}
          </VStack>
        ) : null}
        {!compact ? <CloudControl /> : null}
      </VStack>
    </ScrollView>
  )
}
