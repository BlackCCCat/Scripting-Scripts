import { palette, stageColor } from "../theme"
import { clamp, effectiveInBedMinutes } from "../utils"
import type { DashboardDay } from "./dashboard"

export const STAGE_FILTERS = ["全部", "清醒", "眼动", "核心", "深度", "恢复性"] as const
export type StageFilter = typeof STAGE_FILTERS[number]

export function buildStageSummary(days: DashboardDay[]) {
  const totalSleep = days.reduce((sum, day) => sum + (day.totalSleepMinutes ?? 0), 0)
  const totalInBed = days.reduce((sum, day) => sum + (day.totalInBedMinutes ?? 0), 0)
  const totals = {
    awake: days.reduce((sum, day) => sum + (day.awakeMinutes ?? 0), 0),
    rem: days.reduce((sum, day) => sum + day.sleepStages.asleepREM, 0),
    core: days.reduce((sum, day) => sum + day.sleepStages.asleepCore, 0),
    deep: days.reduce((sum, day) => sum + day.sleepStages.asleepDeep, 0),
    restorative: days.reduce((sum, day) => sum + day.sleepStages.asleepDeep + day.sleepStages.asleepREM, 0),
  }
  const effectiveInBed = effectiveInBedMinutes(totalSleep, totalInBed, totals.awake)
  const awakeRatio = clamp(totals.awake / Math.max(1, effectiveInBed), 0, 1)

  const rows = [
    { label: "清醒", minutes: totals.awake, ratio: awakeRatio, tone: stageColor("awake") },
    { label: "眼动", minutes: totals.rem, ratio: clamp(totals.rem / Math.max(1, totalSleep), 0, 1), tone: stageColor("asleepREM") },
    { label: "核心", minutes: totals.core, ratio: clamp(totals.core / Math.max(1, totalSleep), 0, 1), tone: stageColor("asleepCore") },
    { label: "深度", minutes: totals.deep, ratio: clamp(totals.deep / Math.max(1, totalSleep), 0, 1), tone: stageColor("asleepDeep") },
    { label: "恢复性", minutes: totals.restorative, ratio: clamp(totals.restorative / Math.max(1, totalSleep), 0, 1), tone: palette.accent },
  ]
  return totalSleep ? rows : rows.map(row => ({ ...row, minutes: null }))
}
