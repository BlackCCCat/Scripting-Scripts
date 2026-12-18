import {binding} from '../../services/cloud'
import SleepSources from '../../components/SleepSources'
import {
  Navigation,
  NavigationStack,
  List,
  Section,
  VStack,
  HStack,
  Text,
  Button,
  Image,
  Spacer,
  Toggle,
} from 'scripting'
import StatusCard from '../../components/StatusCard'
import DurationPicker from '../../components/DurationPicker'
import LidControl from '../../components/LidControl'
import { useAwake } from '../../hooks/useAwake'
import SettingsView from './SettingsView'
import LinkPulse from '../../components/LinkPulse'
import { configured } from '../../services/credentials'
export default function HomeView() {
  const dismiss = Navigation.useDismiss()
  const model = useAwake()
  const { settings, edit, ask, clearError, s, busy, run, active, err, duration, saved } =
    model
  if (settings)
    return (
      <SettingsView
        onClose={() => (configured() || binding() ? edit(false) : dismiss())}
        onSaved={saved}
      />
    )
  return (
    <NavigationStack>
      <List
        navigationTitle={settings ? '连接 Mac' : 'Awake'}
        toolbar={{
          cancellationAction: <Button title="完成" action={() => dismiss()} />,
          confirmationAction: (
            <Button
              disabled={!!busy}
              title={settings ? '返回' : '设置'}
              action={() => {
                edit(!settings)
                clearError()
                ask(false)
              }}
            />
          ),
        }}
      >
        {!settings ? (
          <Section>
            <VStack spacing={0} listRowInsets={0} listRowSeparator="hidden" frame={{ maxWidth: Infinity }}>
              <StatusCard small s={s} setup={false} />
            <HStack
              padding={{horizontal: 18, top: 20, bottom: 12}}
              background={{
                colors: [s?.lid ? '#7450AD' : s?.mode === 'screen' ? '#BB5428' : active ? '#007D79' : '#675290',
                  'rgba(135,106,200,0.38)', 'rgba(135,106,200,0.14)', 'rgba(135,106,200,0.05)', 'rgba(135,106,200,0)'],
                startPoint: 'top', endPoint: 'bottom',
              }}
            >
              <LinkPulse busy={busy} />
              <Spacer />
              <Button
                buttonStyle="glass"
                accessibilityLabel={busy ? '同步中' : '刷新连接状态'}
                disabled={!!busy}
                action={() => run()}
              >
                <Image
                  systemName={busy ? 'hourglass' : 'arrow.clockwise'}
                  frame={{ width: 22, height: 22 }}
                />
              </Button>
            </HStack>
            </VStack>
          </Section>
        ) : null}
        {!settings && s ? (
          <Section disabled={!!busy}>
            <Toggle
              title="保持唤醒"
              systemImage="cup.and.saucer.fill"
              value={active}
              onChanged={(v) => run(v ? 'idle' : 'stop')}
            />
            <Toggle
              title="屏幕常亮"
              systemImage="sun.max.fill"
              value={s.mode === 'screen'}
              onChanged={(v) => run(v ? 'screen' : 'idle', active)}
            />
            <Text font="caption">
              {s.timer ? '下一次唤醒与合盖时长' : '唤醒与合盖时长'}
            </Text>
            <DurationPicker duration={duration} run={run} />
          </Section>
        ) : null}
        {err ? <Text foregroundStyle="orange">{err}</Text> : null}
        <LidControl model={model} />
        {!settings && s ? (
          <SleepSources sources={s.sources} host={s.host} />
        ) : null}
      </List>
    </NavigationStack>
  )
}
