import { Button, HStack, Image, Spacer, Text, VStack, useEffect, useMemo, useState } from "scripting"
import { VolumeControls } from "../components/VolumeControls"
import { outputSound, type Output } from "../macos/Native"
import { access, SoundWriter, currentDevice, percent } from "../macos/System"
import type { Adjustment } from "../shared/types"

type Props = {compact: boolean, initial: Output, restore?: () => void, refresh: () => Promise<void>}

export function SystemVolume({compact, initial, refresh, restore}: Props) {
  const [sound, setSound] = useState(initial.sound)
  const [device, setDevice] = useState(initial.device)
  const writer = useMemo(() => new SoundWriter(outputSound, next =>
    setSound(old => old?.level === next?.level && old?.muted === next?.muted ? old : next)), [])

  async function read() {
    const route = currentDevice()
    if (!writer.busy && (access.shell || access.objc)) void writer.change({})
    const next = await route
    setDevice(prev => prev.label === next.label && prev.icon === next.icon ? prev : next)
  }
  useEffect(() => {
    // macOS has no SharedAudioSession route or volume callbacks. Stop on dismissal.
    let timer: number
    const tick = () => {
      void read()
      timer = setTimeout(tick, 2000)
    }
    timer = setTimeout(tick, 2000)
    return () => clearTimeout(timer)
  }, [])
  function change(patch: Adjustment) {
    setSound(previous => previous && {...previous, ...patch})
    void writer.change(patch)
  }
  return <VStack spacing={compact ? 7 : 10} padding={{horizontal: compact ? 14 : 20, vertical: compact ? 12 : 16}}>
    <HStack spacing={9}>
      <Image systemName={device.icon} font={compact ? 17 : 21} foregroundStyle="accentColor"
        frame={{width: compact ? 28 : 34}} accessibilityHidden />
      <VStack alignment="leading" spacing={2}>
        <Text font={compact ? 15 : 19} fontWeight="semibold">系统音量</Text>
        <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1} help={device.label}>{device.label}</Text>
      </VStack>
      <Spacer minLength={0} />
      <Button accessibilityLabel="刷新音量和音源" help={restore ? "刷新音源和权限，右键可恢复全部应用" : "刷新音量、音源并重新检查权限"}
        contextMenu={restore ? {menuItems: <Button title="恢复全部应用原声" action={restore} />} : undefined} buttonStyle="borderless"
        action={() => void refresh().then(read)}>
        <Image systemName="arrow.clockwise" frame={{width: 26, height: 26}} />
      </Button>
    </HStack>
    {sound ? <VolumeControls title="系统" compact={compact} disabled={!access.shell} level={sound.level} muted={sound.muted}
      toggle={() => change({muted: !sound.muted})} adjust={level => change({level: percent(level)})} />
      : <Text font="caption" foregroundStyle="secondaryLabel" frame={{minHeight: 26}}>
        无法读取系统音量，请检查输出设备或权限
      </Text>}
  </VStack>
}
