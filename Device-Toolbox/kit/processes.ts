export interface ProcessInfo {
  name: string
  appName?: string
  bundleId?: string
  isApplication: boolean
  startedAt?: number
}

export interface ProcessSample extends ProcessInfo {
  pid: number
  cpuPercent: number | null
  memoryBytes: number | null
  resident?: boolean
}

// Only the device can positively identify an application process. An executable
// name alone is ambiguous for extensions, daemons and shared system services.
export function processInfo(record: Record<string, unknown>): ProcessInfo {
  const name = typeof record.name === "string" ? record.name.trim() : ""
  const alias = typeof record.realAppName === "string" ? record.realAppName.trim() : ""
  const appName = alias.includes("/") ? alias.match(/\/([^/]+)\.app(?:\/|$)/)?.[1] : alias
  const start = record.startDate instanceof Date ? record.startDate.getTime() : record.startDate
  const bundleId = [record.bundleIdentifier, record.bundleID, record.bundleId, record.CFBundleIdentifier]
    .find((id): id is string => typeof id === "string" && /^[\w-]+(?:\.[\w-]+)+$/.test(id))
  return {
    name: name || appName || "",
    bundleId,
    startedAt: typeof start === "number" && Number.isFinite(start) ? start : undefined,
    appName: appName || undefined,
    isApplication: record.isApplication === true || record.isApplication === 1 || record.isApplication === 1n,
  }
}

export function searchProcesses(rows: ProcessSample[], query: string) {
  const text = query.trim().toLowerCase()
  if (!text) return rows
  const pid = /^(?:pid\s*)?(\d+)$/.exec(text)?.[1]
  return rows.filter(row => row.name.toLowerCase().includes(text)
    || row.appName?.toLowerCase().includes(text) || (pid && String(row.pid).includes(pid)))
}

// The dashboard reads the CPU leader from the first row of the shared sample.
export function byMemory(processes: readonly ProcessSample[]) {
  return processes.slice().sort((a, b) => (b.memoryBytes ?? -1) - (a.memoryBytes ?? -1) || a.pid - b.pid)
}

export function processRanking(processes: ProcessSample[], preferApps: boolean, memoryFirst: boolean) {
  const apps = preferApps ? processes.filter(row => row.isApplication) : []
  const source = apps.length ? apps : processes
  return { rows: memoryFirst ? byMemory(source) : source, appsOnly: apps.length > 0 }
}

// DVT often returns only an executable name. Reject ambiguous aliases such as
// "Runner" rather than attaching an unrelated application's icon.
export function indexProcessApps(apps: Record<string, Record<string, unknown>>) {
  const ids = new Map<string, string | null>()
  for (const [id, app] of Object.entries(apps)) {
    for (const value of [id, app.CFBundleExecutable, app.CFBundleName, app.CFBundleDisplayName]) {
      if (typeof value !== "string" || !value.trim()) continue
      const key = value.trim().toLowerCase()
      ids.set(key, ids.has(key) && ids.get(key) !== id ? null : id)
    }
  }
  return ids
}

export function processBundleId(row: ProcessInfo, ids?: ReturnType<typeof indexProcessApps>) {
  if (row.bundleId) return row.bundleId
  if (!row.isApplication || !ids) return
  const name = ids.get(row.name.toLowerCase())
  const alias = row.appName && ids.get(row.appName.toLowerCase())
  if (name && alias && name !== alias) return
  return name || alias || undefined
}
