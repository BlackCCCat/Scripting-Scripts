import type { DisplayRow, Sound, Source } from "../shared/types"

export type Visibility = "hidden" | "blocked"
type Preference = { name: string, pinned?: boolean, visibility?: Visibility, sound?: Sound }
type Row = Source & Partial<Pick<DisplayRow, "player">>
const key = "AudioVolume.apps.v1"

// Only application identifiers survive relaunches. Never persist a PID, a title,
// an audio object ID or an unidentified shared WebKit service.
export function appID(row: Row) {
  if (row.browser) return row.browser === "Safari" ? "com.apple.Safari" : "com.google.Chrome"
  const id = row.ownerBundle || row.processes[0]?.bundleIdentifier || row.player?.bundle || ""
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(id) && !/^com\.apple\.WebKit(?:\.|$)/i.test(id) ? id : ""
}

function read() {
  const entries = new Map<string, Preference>()
  try {
    const data = Storage.get<Record<string, Preference>>(key)
    for (const [id, p] of Object.entries(data ?? {})) {
      if (!p || typeof p.name !== "string") continue
      const s = p.sound
      if (s && !(Number.isInteger(s.level) && s.level >= 0 && s.level <= 100 && typeof s.muted === "boolean"))
        delete p.sound
      entries.set(id, p)
    }
  } catch { /* Missing or unavailable local storage never prevents manual control. */ }
  return entries
}

export class Preferences {
  private items = read()
  private dirty = new Map<string, Partial<Preference>>()
  private timer?: number
  get(id: string) { return this.items.get(id) }
  get saved() { return [...this.items].filter(([, p]) => p.sound) }
  get excluded() { return [...this.items].filter(([, p]) => p.visibility) }
  reload() {
    if (!this.dirty.size) this.items = read()
  }
  update(id: string, name: string, patch: Partial<Preference>) {
    if (!id) return
    const edit = {...this.dirty.get(id), name, ...patch}
    this.dirty.set(id, edit)
    const item = {...this.get(id), ...edit}
    if (item.pinned || item.visibility || item.sound) this.items.set(id, item)
    else this.items.delete(id)
    if (this.timer != null) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush(), 300)
  }
  flush() {
    if (this.timer != null) clearTimeout(this.timer)
    this.timer = undefined
    if (!this.dirty.size) return
    const items = read()
    for (const [id, patch] of this.dirty) {
      const item = {name: id, ...items.get(id), ...patch}
      if (item.pinned || item.visibility || item.sound) items.set(id, item)
      else items.delete(id)
    }
    try {
      if (Storage.set(key, JSON.parse(JSON.stringify(Object.fromEntries(items))))) this.dirty.clear()
    } catch { /* Retain edits for the next flush. */ }
  }
  visible(rows: DisplayRow[]) {
    const first: DisplayRow[] = [], rest: DisplayRow[] = []
    for (const row of rows) {
      const pref = this.get(appID(row))
      if (!pref?.visibility) (pref?.pinned ? first : rest).push(row)
    }
    return first.concat(rest)
  }
}
