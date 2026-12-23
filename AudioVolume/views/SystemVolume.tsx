import { Button, HStack, Image, Spacer, Text, Toggle, VStack, useEffect, useState } from "scripting"
import { bluetooth, readOutput } from "../macos/Device"
import { VolumeControls } from "../components/VolumeControls"
import { sameOutput, percent, type OutputSnapshot } from "../macos/System"
import type { Adjustment } from "../shared/types"

type Props = {compact: boolean, initial: OutputSnapshot, restore?: () => void, refresh: () => Promise<void>}

export function SystemVolume({compact, initial, refresh, restore}: Props) {
  const [compat, setCompat] = useState(bluetooth.enabled)
  const [snapshot, setSnapshot] = useState(initial)
  const {sound, device} = snapshot

  function read() {
    const next = readOutput()
    setSnapshot(prev => sameOutput(prev, next) ? prev : next)
  }
  useEffect(() => {
    const timer = setInterval(read, 2000)
    return () => clearInterval(timer)
  }, [])
  function change(patch: Adjustment) {
    setSnapshot(readOutput({id: snapshot.id, patch}))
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
      <Button accessibilityLabel="刷新音量和音源" help="刷新音源和权限，右键打开音频选项"
        contextMenu={{menuItems: <>
          <Toggle title="蓝牙兼容模式" value={compat} onChanged={v => { bluetooth.enabled = v; setCompat(v) }} />
          {restore && <Button title="恢复全部应用原声" action={restore} />}
        </>}} buttonStyle="borderless"
        action={() => void refresh().then(read)}>
        <Image systemName="arrow.clockwise" frame={{width: 26, height: 26}} />
      </Button>
    </HStack>
    {sound ? <VolumeControls title="系统" compact={compact} muteDisabled={!sound.canMute} level={sound.level} muted={sound.muted}
      toggle={() => change({muted: !sound.muted})} adjust={level => change({level: percent(level)})} />
      : <Text font="caption" foregroundStyle="secondaryLabel" frame={{minHeight: 26}}>
        无法读取系统音量，请检查输出设备或权限
      </Text>}
  </VStack>
}
