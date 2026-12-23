import { useEffect, useRef, useState } from "scripting"
import { appleScript, runningApplication, runningBrowsers } from "../macos/Native"
import { access } from "../macos/System"
import { pageID, pageScript } from "../services/BrowserMedia"
import { afterToggle, browserStatus, control, inspect, isPlaying, scanPlayers } from "../services/Playback"
import type { Page, Pending, Player, Source, Transport } from "../shared/types"

// Limit synchronous Apple events to small Safari windows on cold open.
// All periodic reads, large windows and other browsers use the async path.
function initialSafariStatus() {
  try {
    const raw = appleScript(pageScript("Safari", undefined, "quick"))
    if (typeof raw === "string" && raw !== "defer" && raw !== "failed") return raw
  } catch {}
}

// A browser can stay alive after its last player or window has closed.
// Cache only desktop players. A browser row needs fresh media or live output.
let recent: Player[] = []
let refreshedAt = 0
type Opening = {players: Player[], ready: Promise<Player[]>}
export async function preparePlayback(sources: Source[]): Promise<Opening> {
  if (!access.shell) return {players: [], ready: Promise.resolve([])}
  const priorityApps: Player[] = runningBrowsers() ?? []
  const endel = runningApplication("com.endel.endel")
  const cached = recent.filter(p => runningApplication(p.bundle)?.pid === p.pid)
  const warm = Date.now() - refreshedAt < 30000 && cached.some(p => p.playing != null || p.seenOutput)
  const early = new Map<number, Promise<Partial<Player>>>()
  const partial = new Map<number, Player>(warm ? cached.map(p => [p.pid, p]) : [])
  const snapshot = () => Array.from(partial.values())
  // Start the Endel control lookup before the synchronous Safari check.
  // App discovery reuses each result only for that process.
  if (endel) priorityApps.unshift({...endel, kind: "accessibility"})
  const first = priorityApps.map(async app => {
    const read = app.browser
      ? browserStatus(app.browser, app.browser === "Safari" ? initialSafariStatus() : undefined)
      : inspect(app)
    const status = read.catch(() => ({}))
    early.set(app.pid, status)
    const player = {...app, ...await status}
    partial.set(app.pid, player)
    return player
  })
  const priority = Promise.all(first)
  const ready = scanPlayers(sources, cached, player => partial.set(player.pid, player), {early})
    .catch(async () => { await priority; return snapshot() })
  if (warm && !first.length) return {players: snapshot(), ready}

  let timer: number | undefined
  const limit = new Promise<Player[]>(resolve => {
    timer = setTimeout(() => resolve(snapshot()), 350)
    if (warm) void priority.then(() => resolve(snapshot()))
    for (const task of first) void task.then(player => {
      if (player.playing != null || player.blocked) resolve(snapshot())
    })
  })
  const players = await Promise.race([ready, limit])
  if (timer != null) clearTimeout(timer)
  return {players, ready}
}

export function usePlayback(sources: Source[], opening: Opening): Transport {
  const [players, setPlayers] = useState<Player[]>(opening.players)
  const state = useRef({players, sources, pending: new Map<number, Pending>(), version: 0, alive: true}).current
  state.sources = sources
  function publish(next: Player[]) {
    recent = next.filter(p => !p.browser && p.bundle !== "com.endel.endel")
    refreshedAt = Date.now()
    if (JSON.stringify(state.players) === JSON.stringify(next)) return
    state.players = next
    setPlayers(next)
  }
  const [pending, setPending] = useState(new Map<number, Pending>())
  const [error, setError] = useState("")
  const [revision, setRevision] = useState(0)
  useEffect(() => () => { state.alive = false }, [])
  const refresh = () => setRevision(v => v + 1)
  useEffect(() => {
    let stopped = false
    let timer: number | undefined
    if (!access.shell) { publish([]); return }
    let openingRead = revision === 0 ? opening.ready : undefined
    let lastSources = ""
    let round = 0
    async function poll() {
      const sequence = state.version
      try {
        const key = state.sources.map(s => s.id).join(",")
        const reuse = round % 4 !== 0 && key === lastSources
        const next = await (openingRead ?? scanPlayers(state.sources, state.players, undefined, {reuse, retry: round === 0}))
        round++
        lastSources = key
        openingRead = undefined
        if (!stopped && !state.pending.size && sequence === state.version) publish(next)
      } catch { /* Volume controls work independently of automation. */ }
      if (!stopped) timer = setTimeout(poll, 4000)
    }
    void poll()
    return () => {
      stopped = true
      if (timer != null) clearTimeout(timer)
    }
  }, [revision])

  async function perform(player: Player, page?: Page) {
    if (!state.alive || state.pending.has(player.pid)) return
    // Give immediate feedback without writing unconfirmed values to recent.
    const desired = !(page?.playing ?? isPlaying(player, state.sources))
    state.pending.set(player.pid, {page: page && pageID(page), playing: desired})
    state.version++
    setPending(new Map(state.pending))
    setError("")
    try {
      const actual = await control(player, page, () => state.alive)
      if (!state.alive || !actual) return
      const next = afterToggle(actual, desired, state.sources)
      publish(state.players.map(p => p.pid === player.pid && p.bundle === player.bundle ? next : p))
    } catch (e) {
      if (!state.alive) return
      setError(e instanceof Error ? e.message : "操作失败，请重试。")
      refresh()
    } finally {
      state.version++
      state.pending.delete(player.pid)
      if (state.alive) setPending(new Map(state.pending))
    }
  }
  return {players, pending, playing: player => isPlaying(player, sources), perform, refresh, error, clear: () => setError("")}
}
