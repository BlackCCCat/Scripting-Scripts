import { execute, runningApplication } from "../macos/Native"
import { accessiblePlayer } from "../macos/PlaybackMenu"
import { discover } from "../macos/Players"
import { processes } from "./Sources"
import { access } from "../macos/System"
import type { Browser, Candidate, DisplayRow, Page, Player, Source } from "../shared/types"
import { helperOwner, pageID, pageScript, parsePages } from "./BrowserMedia"

export function nativeScript(app: Candidate, desired?: boolean) {
  if (!/^[A-Za-z0-9][A-Za-z0-9.-]+$/.test(app.bundle) || app.kind === "browser" || app.kind === "accessibility") throw Error("无效播放器")
  const document = app.kind === "document"
  const state = app.kind === "state"
  const query = state ? `set s to player state
    if s is playing then return "playing"
    if s is paused then return "paused"
    return "idle"` : `if playing${document ? " of front document" : ""} then return "playing"
    return "paused"`
  // Query delayed state changes outside NSAppleScript to keep the UI responsive.
  const wanted = desired ? "playing" : "paused"
  const check = state ? "player state is " + wanted : "playing" +
    (document ? " of targetDocument" : "") + " is " + (desired ? "true" : "false")
  const command = desired === undefined ? query : app.kind === "toggle" ? 'playpause\n    return "ok"'
    : `${document ? "set targetDocument to front document" : ""}
    ${desired ? "play" : "pause"}${document ? " targetDocument" : ""}
    if ${check} then return "${wanted}"
    return "unchanged"`
  return `try
  if application id "${app.bundle}" is not running then return "idle"
  with timeout of 2 seconds
  tell application id "${app.bundle}"
    ${document ? 'if (count of documents) is not 1 then return "idle"' : ""}
    ${command}
  end tell
  end timeout
on error number n
  if n is -1743 then return "denied"
  return "failed"
end try`
}

export function browserMessage(browser: Browser, raw: string) {
  if (raw === "denied") return "系统设置 → 隐私与安全性 → 自动化 → Scripting for Mac → " + browser
  if (raw === "blocked") return browser === "Google Chrome"
    ? "Chrome 菜单栏 → View → Developer → Allow JavaScript from Apple Events"
    : "Safari → 开发 → 允许来自 Apple 事件的 JavaScript"
  if (raw === "offline") return "浏览器未运行。"
  if (raw === "failed") return "无法读取网页，请检查自动化权限后重试。"
  return ""
}

export async function browserStatus(app: Candidate, browser: Browser, known?: Page[], active?: () => boolean): Promise<Partial<Player>> {
  const raw = await execute(pageScript(browser, undefined, true, known, !!active), app,
    active && {active, partial: !!known})
  const pages = parsePages(browser, raw)
  return {pages, error: browserMessage(browser, raw), playing: pages.length ? pages.some(p => p.playing) : undefined,
    blocked: raw === "blocked" || raw === "denied", pane: raw === "denied" ? "Automation" : undefined}
}

function liveStream(app: Candidate, sources: Source[]) {
  return sources.find(s => !s.browser && !s.inactive && (s.ownerBundle === app.bundle ||
    s.processes.some(p => p.pid === app.pid || p.bundleIdentifier === app.bundle)))?.id
}

function validIntent(intent: Player["intent"], stream?: string) {
  // Pausing can leave an open stream. Starting may precede its first output event.
  return intent && intent.stream === stream && Date.now() - intent.at < (intent.playing ? 3000 : 30000)
    ? intent : undefined
}

export function isPlaying(player: Player, sources: Source[]) {
  if (player.playing != null) return player.playing
  const stream = liveStream(player, sources)
  return validIntent(player.intent, stream)?.playing ?? !!stream
}

export function afterToggle(player: Player, playing: boolean, sources: Source[]): Player {
  if (player.playing != null || player.browser || player.blocked ||
      (player.kind !== "toggle" && !player.seenOutput)) return player
  return {...player, intent: {playing, stream: liveStream(player, sources), at: Date.now()}}
}

export async function inspect(app: Candidate): Promise<Player> {
  if (app.browser) return {...app, ...await browserStatus(app, app.browser)}
  const ax = app.kind === "accessibility"
  const toggle = app.kind === "toggle"
  const value = toggle ? await accessiblePlayer(app).catch(() => undefined)
    : ax ? await accessiblePlayer(app) : await execute(nativeScript(app), app)
  const playing = value === "playing" ? true : value === "paused" ? false : undefined
  // Optional AX status must never block a native playpause command.
  if (toggle) return {...app, playing}
  const denied = value === "denied"
  return {...app, playing, blocked: denied, seenOutput: value === "toggle",
    pane: denied ? ax ? "Accessibility" : "Automation" : undefined,
    error: !denied ? "" : ax ? app.name + " 的播放控制需要辅助功能权限。点「设置」查看 Scripting for Mac 的授权。"
      : "在系统设置 → 隐私与安全性 → 自动化中允许 Scripting 控制 " + app.name}
}

// Browser rows require a fresh media snapshot, including for paused tabs.
// Validate the process again here, even if the monitor ran a moment ago.
export function seedPlayers(recent: Player[], resolve: RunningApps["resolve"]) {
  return recent.filter(p => {
    if (p.blocked || (p.playing == null && !p.seenOutput)) return false
    if (p.browser && (!p.pages?.length || p.error)) return false
    return resolve(p.bundle)?.pid === p.pid
  })
}

type ScanOptions = {reuse?: boolean, retry?: boolean}
export async function scanPlayers(sources: Source[], known: Player[],
  {reuse, retry}: ScanOptions = {}): Promise<Player[]> {
  if (!access.ready) return []
  const apps: Candidate[] = reuse
    ? known.filter(p => runningApplication(p.bundle)?.pid === p.pid)
    : discover(sources, known)
  return Promise.all(apps.map(async app => {
    const old = reuse ? app as Player : known.find(p => p.pid === app.pid && p.bundle === app.bundle)
    if (old?.blocked && !retry) return old
    let result: Player
    try {
      if (app.kind === "toggle") {
        const seenOutput = old?.seenOutput || !!liveStream(app, sources)
        // Never scan unrelated windows. Retry a missing AX state on discovery
        // or manual refresh rather than on every lightweight poll.
        const probe = seenOutput && (!reuse || retry || !old?.seenOutput || old.playing != null)
        result = {...(probe ? await inspect(app) : app), seenOutput}
      } else {
        result = await inspect(app)
      }
    } catch {
      result = app.browser ? {...app, pages: [], playing: undefined}
        : {...app, playing: undefined, seenOutput: undefined}
    }
    if (old?.intent) {
      const intent = result.playing == null ? validIntent(old.intent, liveStream(app, sources)) : undefined
      result = {...result, intent}
    }
    return result
  }))
}

// Core Audio remains the only source of session targets. A paused player
// without a live output has transport controls but cannot open a gain session.
type AppInfo = Pick<Candidate, "name" | "pid" | "bundle">
type RunningApps = {
  browsers?: Candidate[]
  resolve: (bundle: string) => AppInfo | null | undefined
  controlled: (id: string) => boolean
}
export function displayRows(sources: Source[], players: Player[], apps?: RunningApps): DisplayRow[] {
  // A helper may briefly outlive its browser. Keep existing sessions
  // reachable for restoration even when the main process has just exited.
  if (apps?.browsers) {
    const live = apps.browsers
    sources = sources.filter(s => !s.browser || apps.controlled(s.id) || live.some(b => b.browser === s.browser))
    players = players.filter(p => !p.browser || live.some(b => b.browser === p.browser && b.pid === p.pid))
  }
  const byPid = new Map(players.map(p => [p.pid, p]))
  const byApp = new Map(players.map(p => [p.browser || p.bundle, p]))
  const used = new Set<number>()
  const rows: DisplayRow[] = sources.map(source => {
    const process = source.processes[0]
    const match = source.browser ? byApp.get(source.browser)
      : source.ownerBundle ? byApp.get(source.ownerBundle)
      : byPid.get(process.pid) ?? byApp.get(process.bundleIdentifier ?? "")
    const player = match && !used.has(match.pid) ? match : undefined
    if (player) used.add(player.pid)
    const owner = source.ownerBundle ? match ?? apps?.resolve(source.ownerBundle) : undefined
    const app = player ?? owner
    const key = source.browser ? "browser:" + source.browser : app ? "app:" + app.pid : source.id
    return {...source, name: owner?.name || source.name, pid: owner?.pid ?? process.pid, player, key}
  })
  for (const player of players) {
    if (used.has(player.pid) || (player.playing == null && !player.seenOutput)) continue
    const key = player.browser ? "browser:" + player.browser : "app:" + player.pid
    rows.push({key, id: key, pid: player.pid, player, browser: player.browser,
      name: player.browser || player.name, processes: []})
  }
  const keys = new Set<string>(), names = new Map<string, DisplayRow>()
  for (const row of rows) {
    const other = names.get(row.name)
    if (other) other.duplicate = row.duplicate = true
    else names.set(row.name, row)
    if (keys.has(row.key)) row.key = row.id
    keys.add(row.key)
  }
  return rows.sort((a,b) => a.name.localeCompare(b.name))
}

export function primaryPage(pages: Page[]) {
  if (pages.length === 1) return pages[0]
  const playing = pages.filter(p => p.playing)
  return playing.length === 1 ? playing[0] : undefined
}

// A live stream can be silent. Use it only to veto a second play press.
async function noEndelOutput(player: Player) {
  try {
    return !processes().some(p => (p.pid === player.pid ||
      (helperOwner(p) || p.bundleIdentifier || p.name) === player.bundle))
  } catch { return false }
}

async function controlEndel(player: Player, alive: () => boolean) {
  const expected = player.playing ? "playing" : "paused"
  const result = await accessiblePlayer(player, expected)
  if (result === "denied" || result === "changed" || result === "idle")
    throw Error("Endel 播放控件已变化，请刷新后重试。")
  if (!alive()) return
  let actual = await inspect(player)
  if (actual.playing === !player.playing) return actual

  // Retry play only after an unchanged control, a fresh paused reading
  // and no output. The AX bridge checks the PID and state again at press.
  if (result === "unchanged" && !player.playing && actual.playing === false &&
      alive() && await noEndelOutput(player) && alive()) {
    await accessiblePlayer(player, "paused")
  } else {
    await new Promise<void>(resolve => setTimeout(() => resolve(), 320))
  }
  if (!alive()) return
  actual = await inspect(player)
  if (actual.playing === !player.playing) return actual
  if (actual.error) throw Error(actual.error)
  throw Error(player.playing ? "Endel 未确认暂停。" : "Endel 未确认后台播放。")
}

export async function control(player: Player, page?: Page, alive = () => true) {
  if (page) {
    if (page.browser !== player.browser) throw Error("网页与浏览器不匹配。")
    const playing = !page.playing
    const raw = await execute(pageScript(page.browser, {page, change: {playing}}), player)
    const error = browserMessage(page.browser, raw)
    if (error) throw Error(error)
    if (!raw) throw Error("网页已变化，请重新展开。")
    if (playing) await new Promise<void>(resolve => setTimeout(() => resolve(), 180))
    const actual = playing ? await execute(pageScript(page.browser, {page, change: {}}, true), player) : raw
    if (actual.startsWith("{") && JSON.parse(actual).playing === playing) {
      const id = pageID(page)
      let matched = false
      const pages = player.pages?.map(p => {
        if (pageID(p) !== id) return p
        matched = true
        return {...p, playing}
      })
      if (!pages || !matched) return inspect(player)
      return {...player, pages, playing: pages.some(p => p.playing)}
    }
    throw Error(browserMessage(page.browser, actual) || (playing ? "网页拒绝播放，请先在网页中点击播放。" : "网页未能暂停。"))
  }
  if (player.browser) throw Error("请展开并选择网页。")
  if (player.kind === "accessibility" || player.kind === "toggle") {
    if (player.bundle === "com.endel.endel" && player.playing != null) return controlEndel(player, alive)
    if (player.kind === "toggle") {
      const result = await execute(nativeScript(player, !player.playing), player)
      if (result === "denied") throw Error("请在系统设置 → 隐私与安全性 → 自动化中授权。")
      if (result !== "ok") throw Error("播放器暂不可用。")
    } else {
      const expected = player.playing == null ? "toggle" : player.playing ? "playing" : "paused"
      const result = await accessiblePlayer(player, expected)
      if (result !== "ok") throw Error("播放控件已变化，请刷新后重试。")
    }
    // A toggle-only control cannot confirm its new state. Do not press
    // it a second time or infer an AX precondition from the displayed icon.
    if (player.playing == null) return player
    for (const delay of [80, 170, 350]) {
      await new Promise<void>(resolve => setTimeout(() => resolve(), delay))
      if (!alive()) return
      const actual = await inspect(player)
      if (actual.playing === !player.playing) return actual
      if (actual.error) throw Error(actual.error)
    }
    throw Error(player.name + " 未确认播放状态变化。")
  }
  const result = await execute(nativeScript(player, !player.playing), player)
  if (result === (player.playing ? "paused" : "playing")) return {...player, playing: !player.playing}
  if (result === "unchanged") {
    for (const delay of [60, 120, 240, 420, 600]) {
      await new Promise<void>(resolve => setTimeout(resolve, delay))
      if (!alive()) return
      const next = await inspect(player)
      if (next.playing === !player.playing) return next
      if (next.error) throw Error(next.error)
    }
    throw Error(player.name + " 未确认播放状态变化。")
  }
  throw Error(result === "denied" ? "请在系统设置 → 隐私与安全性 → 自动化中授权。" : "播放器暂不可用。")
}
