import type { SystemSample } from "./sysmon"
import type { ProcessInfo, ProcessSample } from "./processes"

export const PROCESS_WINDOW = 60

export function sameProcess(target: ProcessSample, current: ProcessInfo & { pid: number }) {
  return target.pid === current.pid && target.name === current.name
    && (!target.bundleId || !current.bundleId || target.bundleId === current.bundleId)
    && (target.startedAt === undefined || current.startedAt === undefined || target.startedAt === current.startedAt)
}

type Reading = { at: number; cpu: number | null; bytes: number | null }
export interface ProcessTrend {
  rows: Reading[]
  latest: ProcessSample
  missing: number
  ended: boolean
}

export function initialTrend(target: ProcessSample): ProcessTrend {
  return { rows: [], latest: target, missing: 0, ended: false }
}

// System and process frames arrive separately. Only process frames can establish
// that a PID has disappeared. Never include a new process reusing the same PID.
export function updateTrend(trend: ProcessTrend, sample: SystemSample): ProcessTrend {
  const at = sample.processAt ?? (sample.processes.length ? sample.at : undefined)
  if (trend.ended || at === undefined || at <= (trend.rows.at(-1)?.at ?? -1)) return trend
  const next = sample.processes.find(row => row.pid === trend.latest.pid)
  if (!next) return { ...trend, missing: trend.missing + 1, ended: trend.missing >= 1 }
  if (!sameProcess(trend.latest, next)) return { ...trend, ended: true }
  const reading = { at, cpu: next.cpuPercent, bytes: next.memoryBytes }
  return {
    rows: [...trend.rows.slice(1 - PROCESS_WINDOW), reading],
    latest: next, missing: 0, ended: false,
  }
}
