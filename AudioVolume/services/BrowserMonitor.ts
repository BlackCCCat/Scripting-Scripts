import { observeAudio, observeTabs, observeWorkspace, type BrowserEvent } from "../macos/BrowserEvents"
import { releaseQueries, runningBrowsers } from "../macos/Native"
import { browserStatus } from "./Playback"
import type { Browser, BrowserApp, Player } from "../shared/types"

type Snapshot = {player: Player, at: number, due: number, full: number}

// Native events are hints, never evidence that a particular tab is playing.
// The slower safety check covers silent tabs, shared streams and Web Audio.
export class BrowserMonitor {
  private snapshots = new Map<Browser, Snapshot>()
  private timer?: number
  private hoverTimer?: number
  private epoch = 0
  private running = false
  private sleeping = false
  private workspace?: () => void
  private audio?: () => void
  private tabs?: () => void
  private pending = new Set<Browser>()
  private onExit?: (browser: Browser) => void

  watchExit(listener: (browser: Browser) => void) {
    this.onExit = listener
    return () => { if (this.onExit === listener) this.onExit = undefined }
  }

  record(player: Player, full = true, now = Date.now()) {
    const browser = player.browser
    if (!browser) return
    const previous = this.snapshots.get(browser)
    if (browser === "Google Chrome") {
      if (!player.pages?.length || previous?.player.pid !== player.pid) this.stopTabs()
      if (this.running && player.pages?.length) this.watchTabs(player.pid)
    }
    if (!this.running && full) this.pending.delete(browser)
    let delay = full ? 90000 : 1000
    if (player.pages?.length) delay = this.audio ? 45000 : 20000
    if (player.error) delay = 60000
    if (player.blocked) delay = Infinity
    this.snapshots.set(browser, {
      player, at: now, due: now + delay,
      full: full ? now + 90000 : previous?.full ?? now,
    })
  }

  opening(now = Date.now()) {
    const result: Player[] = []
    for (const {player, at, due} of this.snapshots.values()) {
      if (now >= at && now < due + 2500 && !player.blocked && !player.error &&
          player.playing != null && player.pages?.length) result.push(player)
    }
    return result
  }

  private watchTabs(pid: number) {
    try { this.tabs ??= observeTabs(pid, this.event) }
    catch { /* Without accessibility, keep the HAL and workspace listeners. */ }
  }

  private stopTabs() {
    this.tabs?.()
    this.tabs = undefined
  }

  private forget(browser: Browser) {
    if (browser === "Google Chrome") this.stopTabs()
    const old = this.snapshots.get(browser)
    if (old) releaseQueries(old.player.pid)
    this.snapshots.delete(browser)
    this.pending.delete(browser)
  }

  private event = (event: BrowserEvent, browser?: Browser) => {
    if (event === "sleep" || event === "wake") {
      this.sleeping = event === "sleep"
      this.cancel()
      this.pending.clear()
      this.snapshots.clear()
      this.stopTabs()
      this.audio?.()
      this.audio = undefined
      releaseQueries()
      if (!this.sleeping) this.schedule(600)
      return
    }
    if (!browser) return
    if (event === "exit" || event === "launch") {
      // A late Apple event from the previous PID must not refill this cache.
      this.cancel()
      this.forget(browser)
      if (event === "exit") this.onExit?.(browser)
    }
    if (this.sleeping) return
    const old = this.snapshots.get(browser)
    if (old?.player.blocked) return
    if (event === "tabs") {
      if (!old?.player.pages?.length || this.pending.has(browser)) return
      // Coalesce a burst of focus changes and cap reads during keyboard navigation.
      this.pending.add(browser)
      this.schedule(Math.max(220, 1100 - (Date.now() - old.at)))
      return
    }
    if (event === "focus" && old && Date.now() - old.at < 3000) return
    if (event !== "exit") this.pending.add(browser)
    this.schedule(event === "audio" ? 300 : 500)
  }

  hover(inside: boolean) {
    if (this.hoverTimer != null) clearTimeout(this.hoverTimer)
    if (!inside || !this.running || this.sleeping) return
    // A quick click cancels this work before any synchronous Apple event.
    this.hoverTimer = setTimeout(() => {
      for (const [browser, {player, at}] of this.snapshots) {
        if (!player.blocked && Date.now() - at > 5000) this.pending.add(browser)
      }
      if (this.pending.size || !this.snapshots.size) this.schedule(0)
    }, 220)
  }

  private cancel() {
    this.epoch++
    if (this.timer != null) clearTimeout(this.timer)
    if (this.hoverTimer != null) clearTimeout(this.hoverTimer)
    this.timer = this.hoverTimer = undefined
  }

  // Retain events until a foreground scan confirms the browser or the
  // next background refresh consumes them after an early dismissal.
  pause() {
    this.running = false
    this.cancel()
  }

  stop() {
    this.pause()
    this.onExit = undefined
    this.pending.clear()
    this.stopTabs()
    this.workspace?.()
    this.audio?.()
    this.audio = this.workspace = undefined
    this.snapshots.clear()
    releaseQueries()
  }

  start() {
    this.pause()
    this.running = true
    try { this.workspace ??= observeWorkspace(this.event) } catch { /* Retry discovery on the safety timer. */ }
    const chrome = this.snapshots.get("Google Chrome")?.player
    if (chrome?.pages?.length) this.watchTabs(chrome.pid)
    this.schedule(250)
  }

  private schedule(ms: number) {
    if (!this.running || this.sleeping) return
    if (this.timer != null) clearTimeout(this.timer)
    if (!Number.isFinite(ms)) return
    const epoch = this.epoch
    this.timer = setTimeout(async () => {
      this.timer = undefined
      if (epoch !== this.epoch) return
      const delay = await this.refresh()
      if (epoch === this.epoch && this.timer == null) this.schedule(delay)
    }, ms)
  }

  async refresh() {
    const epoch = this.epoch
    let next = this.workspace ? Infinity : Date.now() + 30000
    const pending = new Set(this.pending)
    try {
      const apps = runningBrowsers()
      if (!apps) return 30000
      for (const key of pending) if (!apps.some(a => a.browser === key)) this.pending.delete(key)
      if (apps.length && !this.audio) {
        try { this.audio = observeAudio(this.event) } catch { /* Use slower fallback checks. */ }
      } else if (!apps.length && this.audio) {
        this.audio()
        this.audio = undefined
      }
      for (const [browser, {player}] of this.snapshots) {
        if (!apps.some(a => a.browser === browser && a.pid === player.pid)) this.forget(browser)
      }
      for (const app of apps) {
        const old = this.snapshots.get(app.browser)
        const now = Date.now()
        const changed = pending.has(app.browser) && !old?.player.blocked
        if (!old || changed || now < old.at || now >= old.due) {
          this.pending.delete(app.browser)
          await this.check(app, changed ? undefined : old, epoch)
          if (epoch !== this.epoch) {
            if (changed && !this.sleeping && this.snapshots.get(app.browser) === old && old)
              this.pending.add(app.browser)
            return Infinity
          }
        }
        next = Math.min(next, this.snapshots.get(app.browser)?.due ?? next)
      }
    } catch { return 30000 }
    return Math.max(250, next - Date.now())
  }

  private async check(app: BrowserApp, old: Snapshot | undefined, epoch: number) {
    const known = old && old.at <= Date.now() && old.full > Date.now() && old.player.pages?.length ? old.player.pages : undefined
    try {
      const status = await browserStatus(app, app.browser, known, () => epoch === this.epoch)
      if (epoch === this.epoch) this.record({...app, ...status}, !known)
    } catch {
      if (epoch === this.epoch) this.record({...app, error: "failed"})
    }
  }
}
