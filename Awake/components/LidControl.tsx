import { Toggle, Text, Button, HStack, VStack, Section, Spacer, Image } from 'scripting'
import { surface, round } from '../shared/theme'
import type { useAwake } from '../hooks/useAwake'
type Model = ReturnType<typeof useAwake>
import { states } from '../shared/constants'
export function Row({
  title,
  icon,
  value,
  disabled = false,
  onChanged,
}: {
  title: string
  icon: string
  value: boolean
  disabled?: boolean
  onChanged: (v: boolean) => void
}) {
  return (
    <HStack spacing={10}>
      <Image systemName={icon} frame={{ width: 24 }} />
      <Text>{title}</Text>
      <Spacer />
      <Toggle
        title=""
        accessibilityLabel={title}
        value={value}
        toggleStyle="switch"
        disabled={disabled}
        onChanged={onChanged}
      />
    </HStack>
  )
}
export default function LidControl({ model }: { model: Model }) {
  const { s, busy, confirm, run, ask } = model
  if (!s) return null
  return Device.isMac ? (
    <VStack
      alignment="leading"
      spacing={9}
      padding={16}
      background={surface}
      clipShape={round}
    >
      <HStack>
        <Text font="caption" foregroundStyle="secondaryLabel">
          合盖组件
        </Text>
        <Spacer />
        {s.legacy || s.service === 'missing' ? (
          <Button buttonStyle="plain" disabled={s.lid} action={() => run('install')}>
            <Text
              font="caption"
              bold
              foregroundStyle="white"
              padding={7}
              background="#4261BC"
              clipShape="capsule"
            >
              {busy === 'install'
                ? '处理中…'
                : s.lid
                  ? '关闭合盖后更新'
                  : s.legacy
                    ? '更新组件'
                    : '安装组件'}
            </Text>
          </Button>
        ) : (
          <HStack
            spacing={5}
            padding={6}
            background={s.ready ? 'rgba(25,176,123,0.14)' : surface}
            clipShape="capsule"
          >
            <Image
              systemName={s.ready ? 'checkmark.circle.fill' : 'info.circle.fill'}
              foregroundStyle={s.ready ? 'green' : 'orange'}
            />
            <Text font="caption" bold>
              {busy === 'install' ? '安装中…' : states[s.service] || '状态未知'}
            </Text>
          </HStack>
        )}
      </HStack>
      <Row
        title="合盖运行"
        icon="laptopcomputer"
        value={s.lid}
        disabled={!s.lid && (s.legacy || !s.ready || !s.ac || s.disabled !== '0')}
        onChanged={(v) => {
          if (v) ask(true)
          else void run('off')
        }}
      />

      {confirm ? (
        <HStack>
          <Button title="取消" action={() => ask(false)} />
          <Button title="确认全局禁用休眠" action={() => run('on')} />
        </HStack>
      ) : null}
    </VStack>
  ) : (
    <Section disabled={!!busy}>
      <HStack>
        <Text font="caption">合盖组件</Text>
        <Spacer />
        <Text font="caption">
          {s.legacy
            ? '请在 Mac 更新'
            : s.service === 'missing'
              ? '请在 Mac 安装'
              : states[s.service] || '未知'}
        </Text>
      </HStack>
      <Toggle
        title="合盖运行"
        systemImage="laptopcomputer"
        value={s.lid}
        disabled={!s.lid && (s.legacy || !s.ready || !s.ac || s.disabled !== '0')}
        onChanged={(v) => (v ? ask(true) : void run('off'))}
      />

      {confirm ? <Button title="确认全局禁用休眠" action={() => run('on')} /> : null}
      {confirm ? <Button title="取消" action={() => ask(false)} /> : null}
    </Section>
  )
}
