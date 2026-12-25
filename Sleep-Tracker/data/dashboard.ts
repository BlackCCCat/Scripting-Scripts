import type { DailyHealthMetrics, SleepTrackerSettings, SleepTrackerSnapshot } from "../types"
import { addDays, average, clamp, parseDateKey, sleepEfficiencyRatio, startOfDay } from "../utils"

export type DashboardDay = DailyHealthMetrics & {
  sleepScore: number | null
}

export type DashboardBundle = {
  days: DashboardDay[]
  latestDay: DashboardDay | null
  averageSleepMinutes: number
  goalHours: number
}

function filterDays(snapshot: SleepTrackerSnapshot, rangeDays: number): DailyHealthMetrics[] {
  const today = startOfDay(new Date())
  const start = addDays(today, -(rangeDays - 1))
  return snapshot.daily.filter((item) => {
    const d = parseDateKey(item.dateKey)
    return d >= start && d <= today
  })
}

function computeSleepScore(day: DailyHealthMetrics, settings: SleepTrackerSettings): number | null {
  if (day.totalSleepMinutes == null || day.totalSleepMinutes <= 0) return null

  const goal = Math.max(1, settings.sleepGoalMinutes)
  const durationRatio = day.totalSleepMinutes / goal
  const durationComponent =
    durationRatio <= 1
      ? clamp(durationRatio * 100, 0, 100)
      : clamp(100 - (durationRatio - 1) * 38, 72, 100)

  const efficiency = sleepEfficiencyRatio(day.totalSleepMinutes, day.totalInBedMinutes)
  const efficiencyComponent = clamp(efficiency * 100, 0, 100)

  const restorative =
    (day.sleepStages.asleepDeep + day.sleepStages.asleepREM) / Math.max(1, day.totalSleepMinutes)
  const restorativeComponent = clamp((restorative / 0.35) * 100, 0, 100)

  const awakeMinutes = Math.max(0, day.awakeMinutes ?? 0)
  const awakeComponent = clamp(100 - awakeMinutes * 2.2, 0, 100)

  const score =
    durationComponent * 0.42 +
    efficiencyComponent * 0.28 +
    restorativeComponent * 0.18 +
    awakeComponent * 0.12

  return Math.round(clamp(score, 0, 100))
}

export function buildDashboardBundle(
  snapshot: SleepTrackerSnapshot | null,
  settings: SleepTrackerSettings,
  rangeDays: number
): DashboardBundle | null {
  if (!snapshot) return null

  const days = filterDays(snapshot, rangeDays).map((day) => ({
    ...day,
    sleepScore: computeSleepScore(day, settings),
  }))

  const sleepDays = days.filter((day) => day.sleepScore != null)
  const latestDay = [...days].reverse().find((day) => (day.totalSleepMinutes ?? 0) > 0) ?? null
  const averageSleepMinutes = average(sleepDays.map((day) => day.totalSleepMinutes ?? 0))

  return {
    days,
    latestDay,
    averageSleepMinutes: Math.round(averageSleepMinutes),
    goalHours: Math.round((settings.sleepGoalMinutes / 60) * 10) / 10,
  }
}
