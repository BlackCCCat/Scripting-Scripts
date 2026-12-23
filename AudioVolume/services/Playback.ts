import { accessiblePlayer } from "../macos/Accessibility"
import { access, osascript, run } from "../macos/System"
import type { Browser, Candidate, DisplayRow, Page, Player, Source } from "../shared/types"
import { helperOwner, pageID, pageScript, parsePages } from "./BrowserMedia"

// Inspect only local application dictionaries. No dictionary text is used as
// executable code. A command must match a supported public playback contract.
export const classify = String.raw`function classify(xml) {
  const play = /<command\b[^>]*\bname="play"/i.test(xml);
  const pause = /<command\b[^>]*\bname="pause"/i.test(xml);
  const toggle = /<command\b[^>]*\bname="playpause"/i.test(xml);
  if (play && pause) {
    if (/<property\b[^>]*\bname="player state"/i.test(xml) &&
        /<enumerator\b[^>]*\bname="playing"/i.test(xml) &&
        /<enumerator\b[^>]*\bname="paused"/i.test(xml)) return "state";
    if (/<property\b[^>]*\bname="playing"/i.test(xml)) {
      if (/<class(?:-extension)?\b[^>]*(?:extends|name)="document"[^>]*>(?:(?!<\/class)[\s\S])*?<property\b[^>]*name="playing"/i.test(xml))
        return "document";
      if (/<class(?:-extension)?\b[^>]*(?:extends|name)="application"[^>]*>(?:(?!<\/class)[\s\S])*?<property\b[^>]*name="playing"/i.test(xml))
        return "boolean";
    }
  }
  if (toggle) return "toggle";
}`

export function discoveryScript(known: Candidate[], sources: Source[]) {
  const active = sources.flatMap(s => s.browser ? [] : s.processes.map(p => [p.pid, s.ownerBundle ?? p.bundleIdentifier]))
  return String.raw`ObjC.import("AppKit");
${classify}
const known = ${JSON.stringify(known.map(({pid, bundle, kind, browser}) => ({pid, bundle, kind, browser})))};
const active = ${JSON.stringify(active)};
const apps = $.NSWorkspace.sharedWorkspace.runningApplications;
const result = [];
for(let i=0; i<apps.count; i++) {
  try {
    const a = apps.objectAtIndex(i);
    if (Number(a.activationPolicy) !== 0 || a.bundleURL.isNil()) continue;
    const bundle = ObjC.unwrap(a.bundleIdentifier);
    if (!/^[A-Za-z0-9][A-Za-z0-9.-]+$/.test(bundle)) continue;
    const app = {pid:Number(a.processIdentifier), name:ObjC.unwrap(a.localizedName), bundle};
    const existing = known.find(p => p.pid === app.pid && p.bundle === bundle);
    if (existing) {
      result.push(Object.assign(app,existing));
      continue;
    }
    const browser = bundle === "com.google.Chrome" ? "Google Chrome" : bundle === "com.apple.Safari" ? "Safari" : "";
    if (browser) {
      result.push(Object.assign(app,{kind:"browser",browser}));
      continue;
    }
    // These players expose named controls even when already paused at launch.
    // Other apps opt in automatically after appearing as an audio source.
    const fallback = bundle === "com.waizx.aduoer" || bundle === "com.endel.endel" || active.some(v => v[0] === app.pid || v[1] === bundle);
    let kind;
    try {
      const b = $.NSBundle.bundleWithURL(a.bundleURL);
      const file = ObjC.unwrap(b.objectForInfoDictionaryKey("OSAScriptingDefinition"));
      if (file && /^[^/]+\.sdef$/i.test(file)) {
        const path = ObjC.unwrap(b.resourcePath) + "/" + file;
        const xml = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(path,4,null));
        kind = classify(xml);
      }
    } catch (_) {}
    if (!kind && fallback) kind = "accessibility";
    if (kind) result.push(Object.assign(app,{kind}));
  } catch (_) {}
}
JSON.stringify(result);`
}

export function nativeScript(app: Candidate, desired?: boolean) {
  if (!/^[A-Za-z0-9][A-Za-z0-9.-]+$/.test(app.bundle) || app.kind === "browser" || app.kind === "accessibility") throw Error("无效播放器")
  const document = app.kind === "document"
  const state = app.kind === "state"
  const query = state ? `set s to player state
    if s is playing then return "playing"
    if s is paused then return "paused"
    return "idle"` : `if playing${document ? " of front document" : ""} then return "playing"
    return "paused"`
  // One command per click. Read through a delayed player-state transition
  // inside this same osascript process, without waiting for the panel poll.
  const wanted = desired ? "playing" : "paused"
  const check = state ? "player state is " + wanted : "playing" +
    (document ? " of targetDocument" : "") + " is " + (desired ? "true" : "false")
  const command = desired === undefined ? query : app.kind === "toggle" ? 'playpause\n    return "ok"'
    : `${document ? "set targetDocument to front document" : ""}
    ${desired ? "play" : "pause"}${document ? " targetDocument" : ""}
    repeat with waitTime in {0, 0.06, 0.12, 0.24, 0.42, 0.6}
      if waitTime > 0 then delay (contents of waitTime)
      if ${check} then return "${wanted}"
    end repeat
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

export async function browserStatus(browser: Browser, initial?: string): Promise<Partial<Player>> {
  const raw = initial ?? await run(osascript(pageScript(browser, undefined, true)), 10)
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
  if (app.browser) return {...app, ...await browserStatus(app.browser)}
  const ax = app.kind === "accessibility"
  const toggle = app.kind === "toggle"
  const value = toggle ? await accessiblePlayer(app).catch(() => undefined)
    : ax ? await accessiblePlayer(app) : await run(osascript(nativeScript(app)))
  const playing = value === "playing" ? true : value === "paused" ? false : undefined
  // Optional AX status must never block a native playpause command.
  if (toggle) return {...app, playing}
  const denied = value === "denied"
  return {...app, playing, blocked: denied, seenOutput: value === "toggle",
    pane: denied ? ax ? "Accessibility" : "Automation" : undefined,
    error: !denied ? "" : ax ? app.name + " 的播放控制需要辅助功能权限。点「设置」查看 Scripting for Mac 的授权。"
      : "在系统设置 → 隐私与安全性 → 自动化中允许 Scripting 控制 " + app.name}
}

type ScanOptions = {reuse?: boolean, retry?: boolean, early?: Map<number, Promise<Partial<Player>>>}

// Discovery is needed on open, source changes and occasional rechecks.
// Other polls read only existing players and skip denied targets.
export async function scanPlayers(sources: Source[], known: Player[], opening?: (player: Player) => void,
  {reuse, retry, early}: ScanOptions = {}): Promise<Player[]> {
  if (!access.shell) return []
  const apps: Candidate[] = reuse ? known : JSON.parse(await run(osascript(discoveryScript(known, sources), "JavaScript")))
  return Promise.all(apps.map(async app => {
    const old = reuse ? app as Player : known.find(p => p.pid === app.pid && p.bundle === app.bundle)
    if (old?.blocked && !opening && !retry) return old
    let result: Player
    try {
      if (app.kind === "toggle") {
        const seenOutput = old?.seenOutput || !!liveStream(app, sources)
        // Never scan unrelated windows. Retry a missing AX state on discovery
        // or manual refresh rather than on every lightweight poll.
        const probe = seenOutput && (!reuse || retry || !old?.seenOutput || old.playing != null)
        result = {...(probe ? await inspect(app) : app), seenOutput}
      } else {
        const read = early?.get(app.pid)
        result = read ? {...app, ...await read} : await inspect(app)
      }
    } catch { result = app.browser ? {...app, pages: [], playing: undefined} : old ?? app }
    if (old?.intent) {
      const intent = result.playing == null ? validIntent(old.intent, liveStream(app, sources)) : undefined
      result = {...result, intent}
    }
    opening?.(result)
    return result
  }))
}

// AppVolume remains the only source of session targets. A paused player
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
    const processes = await AppVolume.getProcesses()
    return !processes.some(p => p.isRunningOutput && (p.pid === player.pid ||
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
  // and no output. The AX script checks the PID and state again at press.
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
    const raw = await run(osascript(pageScript(page.browser, {page, change: {playing}})))
    const error = browserMessage(page.browser, raw)
    if (error) throw Error(error)
    if (!raw) throw Error("网页已变化，请重新展开。")
    if (playing) await new Promise<void>(resolve => setTimeout(() => resolve(), 180))
    const actual = playing ? await run(osascript(pageScript(page.browser, {page, change: {}}, true))) : raw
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
      const result = await run(osascript(nativeScript(player, !player.playing)))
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
  const result = await run(osascript(nativeScript(player, !player.playing)))
  if (result === (player.playing ? "paused" : "playing")) return {...player, playing: !player.playing}
  if (result === "unchanged") throw Error(player.name + " 未确认播放状态变化。")
  throw Error(result === "denied" ? "请在系统设置 → 隐私与安全性 → 自动化中授权。" : "播放器暂不可用。")
}
