import type { AudioProcess as Process, Source } from "../shared/types"
import { browserFor, helperOwner } from "./BrowserMedia"
const key = (p: Process) => p.objectID + ":" + p.pid

// A session owns its original snapshot. Keep its row even during a pause.
// Additional processes must not silently inherit an existing session's gain.
export function sources(processes: readonly Process[], controlled: Source[]): Source[] {
  const owned = controlled.length ? new Set(controlled.flatMap((s) => s.processes.map(key))) : undefined
  const live = new Set<string>()
  const groups = new Map<string, Source>()
  for (const p of processes) {
    const id = key(p)
    if (live.has(id)) continue
    live.add(id)
    if (owned?.has(id)) continue
    const browser = browserFor(p.hostBundle || p.bundleIdentifier, p.name)
    const ownerBundle = browser ? undefined : p.hostBundle || helperOwner(p)
    const name =
      browser ??
      (ownerBundle === "com.endel.endel" ? "Endel" : p.name || p.bundleIdentifier || "进程 " + p.pid)
    const group = p.bundleIdentifier && p.name ? (p.hostBundle ?? "") + "/" + p.bundleIdentifier + "/" + p.name : id
    const existing = groups.get(group)
    if (existing) existing.processes.push(p)
    else groups.set(group, { id, name, browser, ownerBundle, processes: [p] })
  }
  // Retained session targets can outlive their output. Match the live
  // snapshot without replacing the original objects used for gain.
  const retained = controlled.map((s) =>
    s.processes.some((p) => live.has(key(p))) ? s : { ...s, inactive: true },
  )
  return [...retained, ...groups.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  )
}
