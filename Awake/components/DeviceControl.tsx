import { Button, Divider, HStack, Image, Section, Spacer, Text, VStack, useState } from 'scripting'
import { deviceBinding, forgetDevice, selectDevice } from '../services/remoteDevice'

export default function DeviceControl({ saved }: { saved: () => void }) {
  const [target, setTarget] = useState(deviceBinding())
  const [busy, work] = useState(false)
  const [error, note] = useState('')
  async function choose() {
    work(true)
    note('')
    try {
      if (await selectDevice()) {
        setTarget(deviceBinding())
        saved()
      }
    } catch (e) {
      note(e instanceof Error ? e.message : String(e))
    } finally { work(false) }
  }
  return (
    <Section header={<Text>RemoteDevice</Text>} footer={
      <Text foregroundStyle={error ? 'systemOrange' : 'secondaryLabel'}>
        {error || '外出优先，需在两端 Scripting 的「远程连接」中配置 Tailscale。无需 SSH 密码。'}
      </Text>
    }>
      <VStack alignment="leading" spacing={0} listRowSeparator="hidden">
        {target ? <Text frame={{ minHeight: 44 }}>{target.name}</Text> : null}
        {target ? <Divider /> : null}
        <Button buttonStyle="borderless" disabled={busy} action={choose}>
          <HStack spacing={7} frame={{ maxWidth: Infinity, minHeight: 50 }} contentShape="rect">
            <Spacer />
            <Image systemName="laptopcomputer" />
            <Text>{busy ? '正在验证…' : target ? '重新选择 Mac' : '连接 Mac'}</Text>
            <Spacer />
          </HStack>
        </Button>
        {target ? <Divider /> : null}
        {target ? (
          <Button buttonStyle="borderless" disabled={busy} action={() => {
            forgetDevice(); setTarget(null); note('')
          }}>
            <Text frame={{ maxWidth: Infinity, minHeight: 50, alignment: 'center' }} contentShape="rect">停用 RemoteDevice</Text>
          </Button>
        ) : null}
      </VStack>
    </Section>
  )
}
