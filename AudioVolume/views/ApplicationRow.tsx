import { Button, HStack, Image, ProgressView, Spacer, Text, VStack, useRef, useState } from "scripting"
import { PlayButton } from "../components/PlayButton"
import { VolumeControls } from "../components/VolumeControls"
import { openPrivacy } from "../macos/Native"
import type { AppBadge } from "../services/AppIcons"
import { mixer } from "../services/AudioMixer"
import { appID } from "../services/Preferences"
import { primaryPage } from "../services/Playback"
import type { DisplayRow, Sound, Transport } from "../shared/types"
import { BrowserPages, type PageCache } from "./BrowserPages"

function symbol(name: string) {
  if (/safari|chrome|firefox|edge|浏览器|webkit|brave|arc browser/i.test(name)) return "globe"
  if (/music|音乐|spotify|podcast|播客|sound/i.test(name)) return "music.note"
  if (/video|quicktime|iina|vlc|bilibili|哔哩|影视/i.test(name)) return "play.rectangle.fill"
  if (/facetime|zoom|meeting|teams|会议/i.test(name)) return "video.fill"
  if (/wechat|微信|QQ|telegram|discord|slack/i.test(name)) return "bubble.left.and.bubble.right.fill"
  return "waveform"
}

type RowProps = Sound & {
  source: DisplayRow
  transport: Transport
  compact: boolean
  appBadge?: AppBadge
  phase: "original" | "opening" | "active" | "waiting"
}

export function ApplicationRow({source, transport, compact, appBadge, level, muted, phase}: RowProps) {
  const [expanded, setExpanded] = useState(false)
  const cache = useRef<PageCache>({}).current
  const {browser, id, player} = source
  const primary = browser ? primaryPage(player?.pages ?? []) : undefined
  const canPlay = browser ? !!primary : player?.playing != null || player?.kind === "toggle" || player?.seenOutput
  const permission = player?.error
  const name = appBadge?.name || source.name
  const icon = appBadge?.icon
  const title = source.duplicate ? name + " · " + (source.processes[0]?.pid ?? source.pid) : name
  const size = compact ? 28 : 34

  const app = appID(source)
  const pinned = app && mixer.preference(app)?.pinned
  const heading = <HStack spacing={8} frame={{maxWidth: "infinity"}} contentShape="rect">
    {icon ? <Image image={icon} resizable frame={{width: size, height: size}} accessibilityHidden />
      : <Image systemName={symbol(source.name)} font={compact ? 14 : 17}
        frame={{width: size, height: size}} foregroundStyle="accentColor"
        background={{style: "tertiarySystemFill", shape: {type: "rect", cornerRadius: 8}}} accessibilityHidden />}
    <Text font={compact ? 13 : 15} fontWeight="semibold" lineLimit={1} help={title}>{title}</Text>
    <Spacer minLength={0} />
    {(phase === "opening") && <ProgressView controlSize="small" />}
    {browser && <Image systemName={expanded ? "chevron.down" : permission ? "lock.fill" : "chevron.right"} font="callout"
      foregroundStyle="secondaryLabel" frame={{width: 24, height: 24}} />}
  </HStack>

  return <VStack spacing={7}
    padding={{vertical: 12, horizontal: compact ? 0 : 14}}
    background={compact ? undefined : {style: "quaternarySystemFill", shape: {type: "rect", cornerRadius: 14}}}>
    <HStack spacing={4} contextMenu={app ? {menuItems: <>
      <Button title={pinned ? "取消置顶" : "置顶"} action={() => mixer.organize(app, name, {pinned: !pinned})} />
      <Button title="隐藏应用" action={() => mixer.organize(app, name, {visibility: "hidden"})} />
      <Button title="加入黑名单并恢复原声" action={() => mixer.organize(app, name, {visibility: "blocked"})} />
    </>} : undefined}>
      {browser ? <Button buttonStyle="plain" action={() => setExpanded(v => !v)}
        accessibilityLabel={(expanded ? "收起 " : "展开 ") + title + " 网页"}
        help={permission || (browser === "Safari" ? "Safari 当前窗口的网页播放器" : "Chrome 普通窗口的网页播放器")}>
        {heading}
      </Button> : heading}
      {canPlay && player && <PlayButton player={player} page={primary} transport={transport} title={title} />}
      {!browser && !!permission && <Button buttonStyle="plain" accessibilityLabel="自动化权限"
        help={permission} action={() => player?.pane && void openPrivacy(player.pane)}>
        <Image systemName="lock.fill" frame={{width: 26, height: 26}} />
      </Button>}
    </HStack>
    {source.processes.length > 0 && <HStack spacing={6}>
      <VolumeControls title={title} compact={compact} level={level} muted={muted}
        toggle={() => mixer.change(source, {muted: !mixer.channel(id)?.muted})}
        adjust={value => mixer.change(source, {level: value})} />
      {phase === "waiting" && <Button buttonStyle="borderless" accessibilityLabel="重试连接" help="静音保护中，重试连接"
        action={() => mixer.retry(id)}><Image systemName="arrow.clockwise" /></Button>}
      <Button buttonStyle="borderless" disabled={phase === "original"}
        accessibilityLabel={"恢复 " + title + " 原声"} help="恢复原声并释放会话"
        action={() => void mixer.restore(id)}>
        <Image systemName="arrow.counterclockwise" frame={{width: 24, height: 24}} />
      </Button>
    </HStack>}
    {expanded && browser && <BrowserPages cache={cache} browser={browser} compact={compact} player={player} transport={transport} />}
  </VStack>
}
