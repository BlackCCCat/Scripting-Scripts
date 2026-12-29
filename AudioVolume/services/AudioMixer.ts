import { access } from "../macos/System"
import { runningApplication } from "../macos/Native"
import type { Adjustment, AudioProcess, Source, DisplayRow } from "../shared/types"
import { sources } from "./Grouping"
import { mixer as engine, shutdown } from "./Session"
import { occupied, processes, watchStreams } from "./Sources"
import { appID, Preferences, type Visibility } from "./Preferences"

const prefs = new Preferences()
let live: AudioProcess[] = []
let rows: Source[] = []
let scanError = ""
let timer: number | undefined
let pending: number | undefined
let stopWatching: (() => void) | undefined
let resident = false
const attempted = new Set<string>()
const edited = new Set<string>()
const listeners = new Set<() => void>()

function publish() {
  for (const fn of listeners) fn()
}

function rebuild() {
  const held = engine.retainedSources.flatMap(({snapshot}) => snapshot ? [snapshot] : [])
  rows = sources(live, held)
  publish()
}

function monitor() {
  const missing = resident && access.ready && prefs.saved.some(([id]) =>
    !rows.some(r => appID(r) === id && engine.channel(r.id)))
  if (missing && !stopWatching) {
    try { stopWatching = watchStreams(scan) }
    catch {
      const fallback = setInterval(scan, 5000)
      stopWatching = () => clearInterval(fallback)
    }
  } else if (!missing && stopWatching) {
    stopWatching()
    stopWatching = undefined
  }
}

// Persist only a verified user edit. A failed warm-up never overwrites a
// working preset. Never save automatic recovery or temporary hardware state.
let count = 0
engine.watch(() => {
  let changed = false
  for (const key of edited) {
    const channel = engine.channel(key)
    if (channel && !channel.ready) continue
    edited.delete(key)
    const row = channel?.source.snapshot
    if (!row || !channel) continue
    const {level, muted} = channel
    const sound = level === 100 && !muted ? undefined : {level, muted}
    prefs.update(appID(row), row.name, {sound})
    changed = true
  }
  if (count === engine.count) {
    if (changed) monitor()
    return publish()
  }
  count = engine.count
  rebuild()
  monitor()
  scheduleRestore()
})

function apply(row: Source, patch: Adjustment) {
  const { id, name, browser, ownerBundle, processes, inactive } = row
  const snapshot = { id, name, browser, ownerBundle, processes }
  const targets = processes.map((p) => ({ id: p.objectID, pid: p.pid }))
  void engine.change({ key: id, name, targets, inactive, snapshot }, patch)
}

function scheduleRestore() {
  if (pending != null || !access.ready || !rows.some(r =>
    !r.inactive && !engine.channel(r.id) && !attempted.has(r.id) && prefs.get(appID(r))?.sound)) return
  pending = setTimeout(() => {
    pending = undefined
    for (const [id, pref] of prefs.saved) {
      if (!pref.sound || pref.visibility === "blocked") continue
      const matches = rows.filter(r => appID(r) === id)
      if (matches.length !== 1) continue
      const row = matches[0]
      if (row.inactive || engine.channel(row.id) || attempted.has(row.id)) continue
      const owner = runningApplication(id, true)
      if (!owner || (!row.browser && !row.ownerBundle && !row.processes.every(p => p.pid === owner.pid))) continue
      try { if (occupied(row)) continue } catch { continue }
      attempted.add(row.id)
      apply(row, pref.sound)
    }
  }, 80)
}

function scan() {
  const previous = scanError
  try {
    const next = processes()
    scanError = ""
    if (next.length !== live.length || next.some((p, i) => p !== live[i])) {
      live = next
      rebuild()
      for (const key of attempted) if (!rows.some(r => r.id === key && !r.inactive)) attempted.delete(key)
    }
    scheduleRestore()
  } catch (error) {
    scanError = String(error)
    if (live.length) {
      live = []
      return rebuild()
    }
  }
  if (previous !== scanError) publish()
}

function hide() {
  if (timer != null) clearInterval(timer)
  timer = undefined
  prefs.flush()
}

export const mixer = {
  get rows() { return rows },
  get count() { return engine.count },
  get issue() { return engine.issue || scanError },
  get needsCapture() { return /系统音频权限|系统音频录制/.test(engine.issue) },
  clearIssue() {
    engine.issue = ""
    attempted.clear()
    publish()
  },
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  background() {
    if (resident || !access.ready) return
    resident = true
    if (prefs.saved.length) scan()
    monitor()
  },
  async show() {
    hide()
    if (!access.ready) {
      live = []
      scanError = ""
      engine.reset()
      if (rows.length) rebuild()
      return
    }
    prefs.reload()
    for (const row of rows) if (prefs.get(appID(row))?.visibility === "blocked" && engine.channel(row.id))
      engine.reset(row.id)
    engine.verify()
    scan()
    monitor()
    timer = setInterval(scan, 1200)
    publish()
  },
  hide,
  channel: (id: string) => engine.channel(id),
  visible: (list: DisplayRow[]) => prefs.visible(list),
  preference: (id: string) => prefs.get(id),
  get excluded() { return prefs.excluded },
  get hasSaved() { return prefs.saved.length > 0 },
  organize(id: string, name: string, patch: {pinned?: boolean, visibility?: Visibility}) {
    if (!id) return
    const blocked = patch.visibility === "blocked"
    prefs.update(id, name, blocked ? {...patch, sound: undefined} : patch)
    prefs.flush()
    if (blocked) for (const row of rows) if (appID(row) === id) engine.reset(row.id)
    rebuild()
    monitor()
  },
  change(row: Source, patch: Adjustment) {
    if (!access.ready || prefs.get(appID(row))?.visibility === "blocked") return
    const current = engine.channel(row.id)
    if (appID(row)) edited.add(row.id)
    if (current) void engine.change(current.source, patch)
    else apply(row, patch)
    if (!engine.channel(row.id)) edited.delete(row.id)
  },
  retry: (id: string) => engine.retry(id),
  restore(key?: string) {
    if (key) {
      const row = rows.find(r => r.id === key)
      if (row) prefs.update(appID(row), row.name, {sound: undefined})
    } else {
      for (const [id, p] of prefs.saved) prefs.update(id, p.name, {sound: undefined})
    }
    prefs.flush()
    engine.reset(key)
    monitor()
  },
  shutdown() {
    hide()
    resident = false
    monitor()
    if (pending != null) clearTimeout(pending)
    listeners.clear()
    shutdown()
  },
}
