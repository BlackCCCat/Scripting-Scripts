import { Path } from "scripting"
import { BASE_DIR_NAME } from "../constants"

export type TaskDurationCache = Record<string, number>

export type ProgressSample = { id: string; ms: number; at: number }
const PROGRESS_KEY = "calendar-pomodoro:local-progress"

export function localProgress(): ProgressSample[] {
  return Storage.get<ProgressSample[]>(PROGRESS_KEY) ?? []
}

// 只发布本机从日历核实过的数值。重复读取旧日历不应盖过另一台设备刚保存的记录。
export function recordProgress(totals: TaskDurationCache, taskIds: string[], since: number, lastEvent: TaskDurationCache = {}) {
  const previous = new Map(localProgress().map(item => [item.id, item]))
  const next: ProgressSample[] = []
  for (const id of taskIds) {
    const last = previous.get(id)
    const ms = totals[id]
    if (last && (ms == null || last.ms === ms || last.at > since)) next.push(last)
    else if (ms != null) {
      // 新设备第一次读取可能只拉到了部分日历，以最近事件而非扫描时间判断新旧。
      const at = last ? Date.now() : Math.min(Date.now(), lastEvent[id] ?? (ms ? since : 0))
      next.push({ id, ms, at })
    }
  }
  Storage.set(PROGRESS_KEY, next)
}

export function incrementProgress(taskId: string, delta: number) {
  const list = localProgress()
  const item = list.find(sample => sample.id === taskId)
  if (!item || delta <= 0) return
  item.ms += delta
  item.at = Date.now()
  Storage.set(PROGRESS_KEY, list)
}

// 不把同一个 iCloud 日历在两台设备上的累计值相加。
export function mergeProgress(base: TaskDurationCache, remote: ProgressSample[]) {
  const totals = { ...base }
  const latest = new Map(localProgress().map(item => [item.id, item]))
  for (const item of remote) {
    if (item.at > (latest.get(item.id)?.at ?? 0)) latest.set(item.id, item)
  }
  for (const { id, ms } of latest.values()) {
    if (Object.prototype.hasOwnProperty.call(base, id)) totals[id] = ms
  }
  return totals
}

const TASK_DURATIONS_FILE_NAME = "task-durations.json"

function fmOrThrow(): any {
  const fm = (globalThis as any).FileManager
  if (!fm) throw new Error("FileManager 不可用")
  return fm
}

function pickRootDir(): string {
  const fm = fmOrThrow()
  if (fm.isiCloudEnabled && fm.iCloudDocumentsDirectory) return fm.iCloudDocumentsDirectory
  return fm.documentsDirectory || fm.appGroupDocumentsDirectory || fm.scriptsDirectory || ""
}

function getBaseDir(): string {
  return Path.join(pickRootDir(), BASE_DIR_NAME)
}

function getTaskDurationsPath(): string {
  return Path.join(getBaseDir(), TASK_DURATIONS_FILE_NAME)
}

async function exists(path: string): Promise<boolean> {
  const fm = fmOrThrow()
  if (typeof fm.exists === "function") return !!(await fm.exists(path))
  if (typeof fm.existsSync === "function") return !!fm.existsSync(path)
  return false
}

async function ensureDir(dir: string): Promise<void> {
  const fm = fmOrThrow()
  if (await exists(dir)) return
  if (typeof fm.createDirectory === "function") {
    await fm.createDirectory(dir, true)
    return
  }
  if (typeof fm.createDirectorySync === "function") {
    fm.createDirectorySync(dir, true)
    return
  }
  throw new Error("FileManager.createDirectory 不可用")
}

async function ensureStorage(): Promise<void> {
  await ensureDir(getBaseDir())
}

export async function loadTaskDurationsCache(): Promise<TaskDurationCache> {
  await ensureStorage()
  const fm = fmOrThrow()
  const path = getTaskDurationsPath()
  if (!(await exists(path))) return {}
  try {
    const raw = await fm.readAsString(path)
    const data = JSON.parse(String(raw ?? ""))
    if (!data || typeof data !== "object" || Array.isArray(data)) return {}
    const result: TaskDurationCache = {}
    for (const [taskId, duration] of Object.entries(data)) {
      const value = Number(duration)
      if (taskId && Number.isFinite(value) && value > 0) {
        result[taskId] = value
      }
    }
    return result
  } catch {
    return {}
  }
}

export async function saveTaskDurationsCache(cache: TaskDurationCache): Promise<void> {
  await ensureStorage()
  const fm = fmOrThrow()
  const path = getTaskDurationsPath()
  const text = JSON.stringify(cache, null, 2)
  if (typeof fm.writeAsString === "function") {
    await fm.writeAsString(path, text)
    return
  }
  if (typeof fm.writeAsStringSync === "function") {
    fm.writeAsStringSync(path, text)
    return
  }
  throw new Error("FileManager.writeAsString 不可用")
}
