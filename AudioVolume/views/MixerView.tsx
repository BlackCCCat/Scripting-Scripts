import {
  Button, Divider, GeometryReader, HStack, Image, NativeView, ScrollView, Spacer, Text,
  VStack, useEffect, useMemo, useState,
} from "scripting"
import { preparePlayback, usePlayback } from "../hooks/usePlayback"
import { readOutput } from "../macos/Device"
import { checkAccess, openPrivacy, runningApplication, runningBrowsers } from "../macos/Native"
import { menuHeight, panelHeight, type preparePopover } from "../macos/Popover"
import { access } from "../macos/System"
import { badgeKey, loadBadges } from "../services/AppIcons"
import { mixer } from "../services/AudioMixer"
import { displayRows } from "../services/Playback"
import type { Player } from "../shared/types"
import { ApplicationRow } from "./ApplicationRow"
import { SystemVolume } from "./SystemVolume"

function mixerRows(players: Player[]) {
  const sources = mixer.rows
  const hasBrowser = sources.some(s => s.browser) || players.some(p => p.browser)
  return displayRows(sources, players, {
    browsers: hasBrowser ? runningBrowsers() ?? [] : undefined,
    resolve: runningApplication,
    controlled: id => !!mixer.channel(id),
  })
}

export async function prepareMixer() {
  await checkAccess()
  await mixer.show()
  const initial = readOutput()
  const sourceSnapshot = mixer.rows
  const opening = preparePlayback()
  return {initial, opening, sourceSnapshot, initialRows: mixerRows(opening)}
}

// The content stack, unlike the ScrollView viewport, shrinks on collapse.
function HeightReport({value, report}: {value: number, report: (height: number) => void}) {
  useEffect(() => {
    if (Number.isFinite(value) && value > 0) report(Math.ceil(value))
  }, [value])
  return <Spacer frame={{width: 0, height: 0}} accessibilityHidden />
}

type ViewProps = Awaited<ReturnType<typeof prepareMixer>> & {
  compact?: boolean
  panel?: ReturnType<typeof preparePopover>
}

export function MixerView({compact = false, panel, initial, opening, sourceSnapshot, initialRows}: ViewProps) {
  const [, update] = useState(0)
  useEffect(() => mixer.subscribe(() => update(v => v + 1)), [])
  const sources = mixer.rows
  const transport = usePlayback(sources, opening, panel?.visible)
  const rows = useMemo(() => sources === sourceSnapshot && transport.players === opening
    ? initialRows : mixerRows(transport.players), [sources, transport.players])
  const badges = useMemo(() => access.ready ? loadBadges(rows) : {}, [rows])
  const [ignored, dismiss] = useState(false)
  const denied = ignored ? undefined : transport.players.find(p => p.blocked)
  const hint = ignored || access.ready ? "" : "需要动态 Objective-C 调用和原生 C 函数"
  const problem = mixer.issue || transport.error
  const warning = problem || hint || denied?.error
  const pane = mixer.needsCapture ? "ScreenCapture" : !problem && !hint ? denied?.pane : undefined
  const retry = async () => {
    await checkAccess(true)
    dismiss(false)
    mixer.clearIssue()
    transport.clear()
    transport.refresh()
    await mixer.show()
  }
  const [bodyHeight, setBodyHeight] = useState(0)
  const fallback = compact ? panelHeight(rows, !!warning) : 0
  const height = rows.length && bodyHeight ? menuHeight(0, !!warning) + bodyHeight : fallback
  useEffect(() => { panel?.resize(Math.min(520, height)) }, [height])
  useEffect(() => { if (!rows.length) setBodyHeight(0) }, [rows.length])
  const inset = compact ? 14 : 20
  return <VStack spacing={0} frame={{maxWidth: "infinity", maxHeight: "infinity", alignment: "top"}}
    background={panel ? {
      alignment: "topLeading",
      content: <NativeView allowsHitTesting={false} mount={panel.mount} frame={{width: 1, height: 1}} accessibilityHidden />,
    } : undefined}>
    <SystemVolume initial={initial} compact={compact} refresh={retry}
      restore={mixer.count > 0 ? () => void mixer.restore() : undefined} />
    {(!compact || rows.length > 0 || !!warning) && <Divider />}
    {rows.length ? <ScrollView>
      <VStack spacing={compact ? 0 : 10} padding={{horizontal: inset, vertical: compact ? 0 : 14}}
        background={panel ? <GeometryReader allowsHitTesting={false}>
          {proxy => <HeightReport value={proxy.size.height} report={setBodyHeight} />}
        </GeometryReader> : undefined}>
        {rows.map((row, index) => {
          const c = mixer.channel(row.id)
          return <VStack key={row.key} spacing={0}>
            {compact && index > 0 && <Divider />}
            <ApplicationRow source={row} transport={transport}
              appBadge={badges[badgeKey(row)]} compact={compact}
              level={c?.level ?? 100} muted={c?.muted ?? false}
              phase={!c ? "original" : c.waiting !== undefined ? "waiting" : c.ready ? "active" : "opening"} />
          </VStack>
        })}
      </VStack>
    </ScrollView> : compact || warning || transport.checking ? null : <VStack spacing={8} padding={{horizontal: inset}}
      frame={{maxWidth: "infinity", maxHeight: "infinity"}}>
      <VStack spacing={10}>
        <Image systemName="waveform" font={36} foregroundStyle="secondaryLabel" accessibilityHidden />
        <Text font="headline">暂无应用播放声音</Text>
        <Text font="callout" multilineTextAlignment="center" foregroundStyle="secondaryLabel">
          通过默认输出设备播放音乐或视频后，即可单独调节。
        </Text>
      </VStack>
    </VStack>}
    {!!warning && <HStack spacing={8} padding={{horizontal: inset, vertical: 8}}>
      <Image systemName={pane || hint || denied ? "lock.fill" : "exclamationmark.triangle.fill"} foregroundStyle="systemOrange" />
      <Text font="caption" frame={{maxWidth: "infinity", alignment: "leading"}}>
        {hint && !problem ? hint + "。请在 Scripting → 设置 → 脚本权限中允许。" : warning}
      </Text>
      {pane && <Button title="设置" action={() => void openPrivacy(pane)} />}
      <Button buttonStyle="plain" accessibilityLabel={mixer.issue ? "重新检查权限" : "关闭提示"} action={() => {
        if (mixer.issue) return void retry()
        if (!problem) dismiss(true)
        mixer.clearIssue()
        transport.clear()
      }}>
        <Image systemName={mixer.issue ? "arrow.clockwise" : "xmark.circle.fill"} foregroundStyle="secondaryLabel" />
      </Button>
    </HStack>}
    {!compact && rows.length > 0 && <VStack spacing={0}>
      <Divider />
      <HStack spacing={7} padding={{horizontal: inset, vertical: 13}}>
        <Image systemName="macwindow" foregroundStyle="secondaryLabel" accessibilityHidden />
        <Text font="caption" foregroundStyle="secondaryLabel">关窗时撤销本窗口的应用调节，系统音量保留</Text>
        <Spacer minLength={0} />
      </HStack>
    </VStack>}
  </VStack>
}
