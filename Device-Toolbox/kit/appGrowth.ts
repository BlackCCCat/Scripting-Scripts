import type { AppEntry, AppSizes } from "./apps"

type Entry = [id: string, name: string, app: number | null, data: number | null]
export type Snapshot = { at: number; rows: Entry[] }
export type Period = 0 | 7 | 30
export type Metric = "total" | "app" | "data"
const key = "appUsageHistory_v1"

function bytes(n: number | null) {
  return n !== null && Number.isSafeInteger(n) && n >= 0 ? n : null
}

export function snapshot(apps: Pick<AppEntry, "name" | "bundleId">[], sizes: Map<string, AppSizes>, at = Date.now()): Snapshot | null {
  const rows: Entry[] = apps.map(({ bundleId, name }) => {
    const size = sizes.get(bundleId)
    return [bundleId, name, bytes(size?.appSize ?? null), bytes(size?.dataSize ?? null)]
  })
  // Missing fields mean unknown, never zero. Do not store an entirely empty scan.
  return rows.some(row => row[2] !== null || row[3] !== null) ? { at, rows } : null
}

function day(at: number) {
  const date = new Date(at)
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
}

// Keep both recent visits, then the last reading of each earlier calendar day.
export function retain(history: Snapshot[], fresh: Snapshot): Snapshot[] {
  const today = day(fresh.at)
  const days = new Set([today])
  const kept = [fresh]
  for (const item of history) {
    const d = day(item.at)
    if (item.at >= fresh.at || today - d > 35 || (kept.length > 1 && days.has(d))) continue
    days.add(d)
    kept.push(item)
  }
  return kept
}

export function baseline(history: Snapshot[], period: Period) {
  if (!period) return history[1]
  // Use the earliest saved reading inside the interval. Always show its actual date.
  const latest = history[0]
  return latest && history.slice(1).reverse().find(item => day(latest.at) - day(item.at) <= period)
}

export function usage(row: Entry, metric: Metric): number | null {
  if (metric === "app") return row[2]
  if (metric === "data") return row[3]
  return row[2] === null || row[3] === null ? null : row[2] + row[3]
}

export function changes(latest: Snapshot, previous: Snapshot, metric: Metric) {
  const old = new Map(previous.rows.map(row => [row[0], row]))
  const ranked: { id: string; name: string; from: number; to: number; delta: number }[] = []
  const added: Entry[] = []
  let missing = 0
  for (const row of latest.rows) {
    const [id, name] = row
    const before = old.get(id)
    if (!before) { added.push(row); continue }
    old.delete(id)
    const from = usage(before, metric), to = usage(row, metric)
    if (from === null || to === null) { missing++; continue }
    ranked.push({ id, name, from, to, delta: to - from })
  }
  ranked.sort((a, b) => b.delta - a.delta || b.to - a.to)
  return { ranked, added, removed: Array.from(old.values()), missing }
}

export function loadHistory(): Snapshot[] {
  const value = Storage.get<Snapshot[]>(key)
  return Array.isArray(value) ? value.filter(s => s && Number.isFinite(s.at) && Array.isArray(s.rows)) : []
}

export function recordSizes(apps: AppEntry[], sizes: Map<string, AppSizes>) {
  const item = snapshot(apps, sizes)
  if (!item) return null
  try {
    const next = retain(loadHistory(), item)
    return Storage.set(key, next) ? next : null
  } catch {
    return null
  }
}

export function clearHistory() { Storage.remove(key) }
