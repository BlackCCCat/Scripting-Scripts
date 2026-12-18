import { Button, Text, VStack, HStack, Image, Spacer, Section, useState } from 'scripting'
import { binding, disableCloud, selectCloud } from '../services/cloud'
import { surface, round } from '../shared/theme'

export default function CloudControl({ saved }: { saved?: () => void }) {
  const [enabled, set] = useState(!!binding())
  const [message, note] = useState('')
  const [busy, work] = useState(false)
  async function toggle() {
    work(true)
    note('')
    try {
      if (enabled) { disableCloud(); set(false); return }
      if (await selectCloud()) { set(true); saved?.() }
    } catch (e) {
      note(e instanceof Error ? e.message : String(e))
    } finally { work(false) }
  }
  const title = busy ? '正在验证…' : enabled ? '停用 iCloud 控制' : '启用 iCloud 控制'
  const hint = message || (Device.isMac ? '保持菜单栏运行。' : '选择 Mac 上的同一私有库，无需 SSH 密码。') + '同步设备名、电源状态及进程信息，请勿共享。'
  if (!Device.isMac) return (
    <Section footer={<Text foregroundStyle={message ? 'systemOrange' : 'secondaryLabel'}>{hint}</Text>}>
      <Button action={toggle} disabled={busy}>
        <HStack spacing={7} frame={{maxWidth: Infinity, minHeight: 44}}>
          <Spacer />
          <Image systemName={enabled ? 'icloud.slash' : 'icloud'} />
          <Text>{title}</Text>
          <Spacer />
        </HStack>
      </Button>
    </Section>
  )
  return (
    <VStack alignment="leading" spacing={8} padding={16} background={surface} clipShape={round}>
      <HStack>
        <Image systemName="icloud" foregroundStyle="systemBlue" />
        <Text bold>iCloud 远程控制</Text>
        <Spacer />
        <Button disabled={busy} title={busy ? '验证中…' : enabled ? '停用' : '启用'} action={toggle} />
      </HStack>
      <Text font="caption" foregroundStyle={message ? 'systemOrange' : 'secondaryLabel'}>{hint}</Text>
    </VStack>
  )
}
