import { access } from "../macos/System"
import type { Adjustment, AudioProcess, Source } from "../shared/types"
import { sources } from "./Grouping"
import { mixer as engine, shutdown } from "./Session"
import { processes } from "./Sources"

let live: AudioProcess[] = []
let rows: Source[] = []
let scanError = ""
let timer: number | undefined
const listeners = new Set<() => void>()

function publish() {
  for (const fn of listeners) fn()
}

function rebuild() {
  const held = engine.retainedSources.flatMap(({snapshot}) => snapshot ? [snapshot] : [])
  rows = sources(live, held)
  publish()
}

// Gain edits do not invalidate player discovery, badges or expanded rows.
let count = 0
engine.watch(() => {
  if (count === engine.count) return publish()
  count = engine.count
  rebuild()
})

function scan() {
  const previous = scanError
  try {
    const next = processes()
    scanError = ""
    if (next.length !== live.length || next.some((p, i) => p !== live[i])) {
      live = next
      return rebuild()
    }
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
}

export const mixer = {
  get rows() {
    return rows
  },
  get count() {
    return engine.count
  },
  get issue() {
    return engine.issue || scanError
  },
  get needsCapture() {
    return /系统音频权限|系统音频录制/.test(engine.issue)
  },
  clearIssue() {
    engine.issue = ""
    publish()
  },
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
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
    engine.verify()
    scan()
    timer = setInterval(scan, 1200)
    publish()
  },
  hide,
  channel: (id: string) => engine.channel(id),
  change(row: Source, patch: Adjustment) {
    if (!access.ready) return
    const current = engine.channel(row.id)
    if (current) return void engine.change(current.source, patch)
    const { id, name, browser, ownerBundle, processes, inactive } = row
    const snapshot = { id, name, browser, ownerBundle, processes }
    const targets = processes.map((p) => ({ id: p.objectID, pid: p.pid }))
    void engine.change({ key: id, name, targets, inactive, snapshot }, patch)
  },
  retry: (id: string) => engine.retry(id),
  restore: (id?: string) => engine.reset(id),
  shutdown() {
    hide()
    listeners.clear()
    shutdown()
  },
}
