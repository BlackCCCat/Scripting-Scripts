import type { MemoryBreakdown, SysmonSample } from "rsd-sdk"
import type { SystemSample } from "../../kit/sysmon"

export const TREND_LENGTH = 30
export const HISTORY_LIMIT = 600
type Point = { label: Date; value: number }

export interface SampleHistory {
  latest: SystemSample | null
  cpu: Point[]
  peaks: Point[]
  performance: SysmonSample | null
  memory: MemoryBreakdown[]
}

export function emptyHistory(): SampleHistory {
  return { latest: null, cpu: [], peaks: [], performance: null, memory: [] }
}

function append(points: Point[], at: number, value?: number | null) {
  if (value == null || !Number.isFinite(value) || value < 0) return points
  return [...points.slice(1 - HISTORY_LIMIT), { label: new Date(at), value }]
}

// DTX can send CPU, memory and process rows separately. Retain numerical
// histories and one current process table, never a table for every second.
export function accumulate(history: SampleHistory, sample: SystemSample): SampleHistory {
  const { latest, performance: previous } = history
  const delta = sample.performance
  const scopeChanged = previous && delta?.cpuPercent != null && previous.cpuScope !== delta.cpuScope
  const next = delta && {
    at: delta.at,
    cpuPercent: delta.cpuPercent ?? previous?.cpuPercent ?? null,
    cpuScope: delta.cpuPercent === null ? previous?.cpuScope ?? "device" : delta.cpuScope,
    memory: delta.memory ?? previous?.memory ?? null,
  }
  return {
    latest: {
      ...sample,
      cpuPercent: sample.cpuPercent ?? latest?.cpuPercent ?? null,
      processAt: sample.processAt ?? (sample.processes?.length ? sample.at : latest?.processAt),
      processes: sample.processAt !== undefined || sample.processes?.length ? sample.processes : latest?.processes ?? [],
      memory: sample.memory?.size ? sample.memory : latest?.memory ?? sample.memory,
    },
    cpu: append(scopeChanged ? [] : history.cpu, sample.at, sample.cpuPercent),
    peaks: append(history.peaks, sample.at, sample.processes?.[0]?.cpuPercent),
    performance: next ?? previous,
    memory: delta?.memory ? [...history.memory.slice(1 - TREND_LENGTH), delta.memory] : history.memory,
  }
}
