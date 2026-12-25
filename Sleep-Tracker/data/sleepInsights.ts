import type { DailyHealthMetrics, SleepSegment, SleepStageKey } from "../types"

type Stage = Exclude<SleepStageKey, "inBed">
type Interval = { stage: Stage; start: number; end: number }

// Health can include a generic asleep interval covering a second source's detailed stages.
function mergeSegments(segments: SleepSegment[]) {
  const events: { time: number; stage: Stage; delta: number }[] = []
  for (const segment of segments) {
    const { stage } = segment
    if (stage === "inBed") continue
    const start = Date.parse(segment.startISO)
    const end = Date.parse(segment.endISO)
    if (!(end > start)) continue
    events.push({ time: start, stage, delta: 1 }, { time: end, stage, delta: -1 })
  }
  events.sort((a, b) => a.time - b.time)

  const active = new Map<Stage, number>()
  const intervals: Interval[] = []
  for (let i = 0; i + 1 < events.length; i++) {
    const { time: start, stage, delta } = events[i]
    const count = (active.get(stage) ?? 0) + delta
    if (count) active.set(stage, count)
    else active.delete(stage)
    const end = events[i + 1].time
    if (start === end || !active.size) continue

    const specific = [...active.keys()].filter(key => key !== "asleepUnspecified")
    const current = active.has("awake") ? "awake" : specific.length === 1 ? specific[0] : "asleepUnspecified"
    const previous = intervals[intervals.length - 1]
    if (previous?.stage === current && previous.end === start) previous.end = end
    else intervals.push({ stage: current, start, end })
  }
  return intervals
}

export function sleepTimeline(segments: SleepSegment[]) {
  const blocks = mergeSegments(segments)
  // Only awake intervals bracketed by sleep count as overnight interruptions.
  while (blocks[0]?.stage === "awake") blocks.shift()
  while (blocks[blocks.length - 1]?.stage === "awake") blocks.pop()
  if (!blocks.some(block => block.stage !== "asleepUnspecified")) return null

  let awakenings = 0
  let longest = 0
  let current = 0
  let previousEnd = 0
  for (const block of blocks) {
    if (block.start !== previousEnd) current = 0
    if (block.stage === "awake") {
      awakenings++
      current = 0
    } else {
      current += block.end - block.start
      longest = Math.max(longest, current)
    }
    previousEnd = block.end
  }
  return {
    blocks,
    start: blocks[0].start,
    end: blocks[blocks.length - 1].end,
    awakenings,
    longestMinutes: Math.round(longest / 60000),
  }
}

export function sleepGoalSummary(days: Pick<DailyHealthMetrics, "totalSleepMinutes">[], goal: number) {
  let recorded = 0
  let reached = 0
  let shortfall = 0
  for (const { totalSleepMinutes: minutes } of days) {
    if (minutes == null || !Number.isFinite(minutes) || minutes <= 0) continue
    recorded++
    if (minutes >= goal) reached++
    else shortfall += goal - minutes
  }
  if (!recorded) return null
  return {
    recorded,
    reached,
    ratio: reached / recorded,
    averageShortfall: reached === recorded ? 0 : Math.round(shortfall / (recorded - reached)),
  }
}
