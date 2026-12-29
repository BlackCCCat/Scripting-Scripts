import { Button, HStack, Image, Menu, Spacer, Text, Toggle, VStack, useEffect, useState } from "scripting"
import { mixer } from "../services/AudioMixer"
import { deviceLocks } from "../services/DeviceLocks"
import { bluetooth, listDevices, readOutput, type AudioDevice } from "../macos/Device"
import { VolumeControls } from "../components/VolumeControls"
import { access, sameOutput, percent, type OutputSnapshot } from "../macos/System"
import type { Adjustment } from "../shared/types"

type Props = {expanded: boolean, toggle: () => void, compact: boolean, initial: OutputSnapshot, restore?: () => void, refresh: () => Promise<void>}

export function SystemVolume({expanded, toggle, compact, initial, refresh, restore}: Props) {
  const [compat, setCompat] = useState(bluetooth.enabled)
  const [snapshot, setSnapshot] = useState(initial)
  const {sound, device} = snapshot
  const excluded = mixer.excluded
  const [outputs, setOutputs] = useState<AudioDevice[]>([])
  const [request, setRequest] = useState<AudioDevice | null>(null)
  const [failed, setFailed] = useState(false)
  function reload() {
    setOutputs(listDevices("outp"))
    read()
  }

  function read() {
    const next = readOutput()
    setSnapshot(prev => sameOutput(prev, next) ? prev : next)
  }
  useEffect(() => {
    if (!access.ready) return
    const unsubscribe = deviceLocks.subscribe(reload)
    setOutputs(listDevices("outp"))
    const timer = setInterval(deviceLocks.ready ? read : reload, 2000)
    return () => {
      clearInterval(timer)
      unsubscribe()
    }
  }, [access.ready])
  useEffect(() => {
    if (!request) return
    const timer = setTimeout(() => {
      const next = readOutput()
      setSnapshot(next)
      setFailed(next.id !== request.id || !listDevices("outp").some(o => o.id === next.id && o.uid === request.uid))
      setRequest(null)
    }, 2500)
    return () => clearTimeout(timer)
  }, [request])
  useEffect(() => {
    if (!failed) return
    const timer = setTimeout(() => setFailed(false), 3000)
    return () => clearTimeout(timer)
  }, [failed])
  function choose(target: AudioDevice) {
    const ok = deviceLocks.output.choose(target)
    setFailed(!ok)
    setRequest(ok ? target : null)
    reload()
  }
  function change(patch: Adjustment) {
    setSnapshot(readOutput({id: snapshot.id, patch}))
  }
  const label = <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>
    {failed ? "切换失败，请重试" : device.label}
  </Text>
  return <VStack spacing={compact ? 7 : 10} padding={{horizontal: compact ? 14 : 20, vertical: compact ? 12 : 16}}>
    <HStack spacing={9}>
      <Image systemName={device.icon} font={compact ? 17 : 21} foregroundStyle="accentColor"
        frame={{width: compact ? 28 : 34}} accessibilityHidden />
      <VStack alignment="leading" spacing={2}>
        <Text font={compact ? 15 : 19} fontWeight="semibold">系统音量</Text>
        {access.ready ? <Button buttonStyle="plain" action={toggle}
          accessibilityLabel={(expanded ? "收起" : "展开") + "音频设备，当前为 " + device.label}
          help="选择输出和麦克风，右键快速切换输出"
          contextMenu={{menuItems: <>{outputs.map(o => <Button key={o.uid} title={o.name}
            systemImage={snapshot.id === o.id ? "checkmark" : undefined} action={() => choose(o)} />)}</>}}>
          <HStack spacing={4} contentShape="rect">
            {label}
            <Image systemName={expanded ? "chevron.up" : "chevron.down"} font={10} foregroundStyle="secondaryLabel" />
          </HStack>
        </Button> : label}
      </VStack>
      <Spacer minLength={0} />
      <Button accessibilityLabel="刷新音量和音源" help="刷新音源和权限，右键打开音频选项"
        contextMenu={{menuItems: <>
          <Toggle title="蓝牙兼容模式" value={compat} onChanged={v => { bluetooth.enabled = v; setCompat(v) }} />
          {(["hidden", "blocked"] as const).map(kind => {
            const apps = excluded.filter(([, p]) => p.visibility === kind)
            return apps.length ? <Menu key={kind} title={kind === "blocked" ? "移出黑名单" : "重新显示"}>
              {apps.map(([id, p]) => <Button key={id} title={p.name}
                action={() => mixer.organize(id, p.name, {visibility: undefined})} />)}
            </Menu> : null
          })}
          {restore && <Button title="恢复全部应用原声" action={restore} />}
        </>}} buttonStyle="borderless"
        action={() => void refresh().then(reload)}>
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
