import { useEffect, useRef, useState } from "scripting"
import { runningApplication } from "../macos/Native"
import { access } from "../macos/System"
import { BrowserMonitor } from "../services/BrowserMonitor"
import { pageID } from "../services/BrowserMedia"
import { afterToggle, control, isPlaying, scanPlayers, seedPlayers } from "../services/Playback"
import type { Page, Pending, Player, Source, Transport } from "../shared/types"

// No browser event, AX walk or application enumeration in the click handler.
export const browsers = new BrowserMonitor()
let recent: Player[] = []
let refreshedAt = 0
export function preparePlayback() {
  if (!access.ready) return []
  const now = Date.now()
  const apps = now >= refreshedAt && now - refreshedAt < 15000 ? recent : []
  return seedPlayers([...apps, ...browsers.opening(now)], runningApplication)
}

export function usePlayback(sources: Source[], opening: Player[], visible?: Promise<boolean>): Transport {
  const [checking, setChecking] = useState(access.ready && !visible)
  const [players, setPlayers] = useState<Player[]>(opening)
  const state = useRef({players, sources, pending: new Map<number, Pending>(), version: 0, alive: true}).current
  state.sources = sources
  function publish(next: Player[]) {
    recent = next.filter(p => !p.browser && !p.blocked && (p.playing != null || p.seenOutput))
    refreshedAt = Date.now()
    if (JSON.stringify(state.players) === JSON.stringify(next)) return
    state.players = next
    setPlayers(next)
  }
  const [pending, setPending] = useState(new Map<number, Pending>())
  const [error, setError] = useState("")
  const [revision, setRevision] = useState(0)
  useEffect(() => () => { state.alive = false }, [])
  useEffect(() => browsers.watchExit(browser => {
    state.version++
    if (state.players.some(player => player.browser === browser))
      publish(state.players.filter(player => player.browser !== browser))
  }), [])
  const refresh = () => setRevision(v => v + 1)
  useEffect(() => {
    let stopped = false
    let timer: number | undefined
    if (!access.ready) { publish([]); return }
    let lastSources = ""
    let round = 0
    async function poll() {
      if (stopped) return
      const sequence = state.version
      try {
        const key = state.sources.map(s => s.id).join(",")
        const reuse = round % 4 !== 0 && key === lastSources
        const next = await scanPlayers(state.sources, state.players, {reuse, retry: round === 0})
        round++
        lastSources = key
        if (!stopped && !state.pending.size && sequence === state.version) {
          for (const player of next) browsers.record(player)
          publish(next)
        }
      } catch { /* Volume controls work independently of automation. */ }
      if (!stopped) {
        if (!visible) setChecking(false)
        timer = setTimeout(poll, 4000)
      }
    }
    // Do not let synchronous native calls compete with presentation. If the
    // host cannot identify the popover, start after a short fallback window.
    let started = false
    const start = () => {
      if (stopped || started) return
      started = true
      if (timer != null) clearTimeout(timer)
      timer = setTimeout(poll, 0)
    }
    if (visible && !revision) {
      timer = setTimeout(start, 180)
      void visible.then(shown => {
        if (shown) start()
        else {
          stopped = true
          if (timer != null) clearTimeout(timer)
        }
      })
    } else start()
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
      if (player.browser && !state.players.some(p => p.pid === player.pid && p.browser === player.browser)) return
      const next = afterToggle(actual, desired, state.sources)
      browsers.record(next, false)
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
  return {players, checking, pending, playing: player => isPlaying(player, sources), perform, refresh, error, clear: () => setError("")}
}
