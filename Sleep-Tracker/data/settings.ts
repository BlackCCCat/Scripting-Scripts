import type { SleepTrackerSettings, WidgetStyle } from "../types"

const SETTINGS_KEY = "sleep_tracker.settings.v2"

type WidgetOption = { key: WidgetStyle; label: string }

export const WIDGET_STYLE_OPTIONS_SMALL: WidgetOption[] = [
  { key: "score", label: "睡眠评分" },
  { key: "schedule", label: "作息时间" },
]

export const WIDGET_STYLE_OPTIONS_TREND: WidgetOption[] = [
  { key: "duration", label: "睡眠时长" },
  { key: "stages", label: "睡眠阶段" },
  { key: "regularity", label: "睡眠规律" },
  { key: "bedtime", label: "入睡时间" },
  { key: "goal", label: "睡眠目标" },
]

const DEFAULT_SETTINGS: SleepTrackerSettings = {
  sleepGoalMinutes: 8 * 60,
  widgetStyleSmall: "score",
  widgetStyleMedium: "duration",
  widgetStyleLarge: "duration",
  useMockData: false,
}

function normalizeSettings(raw: any): SleepTrackerSettings {
  const sleepGoalMinutes = Number(raw?.sleepGoalMinutes)

  // Older snapshots stored one widgetStyle for every size.
  function widgetStyle(key: "widgetStyleSmall" | "widgetStyleMedium" | "widgetStyleLarge") {
    const options = key === "widgetStyleSmall" ? WIDGET_STYLE_OPTIONS_SMALL : WIDGET_STYLE_OPTIONS_TREND
    return options.find(option => option.key === raw?.[key])?.key
      ?? options.find(option => option.key === raw?.widgetStyle)?.key
      ?? DEFAULT_SETTINGS[key]
  }

  return {
    sleepGoalMinutes: Number.isFinite(sleepGoalMinutes)
      ? Math.min(10 * 60, Math.max(6 * 60, Math.round(sleepGoalMinutes)))
      : DEFAULT_SETTINGS.sleepGoalMinutes,
    widgetStyleSmall: widgetStyle("widgetStyleSmall"),
    widgetStyleMedium: widgetStyle("widgetStyleMedium"),
    widgetStyleLarge: widgetStyle("widgetStyleLarge"),
    useMockData: typeof raw?.useMockData === "boolean" ? raw.useMockData : DEFAULT_SETTINGS.useMockData,
  }
}

export function loadSleepTrackerSettings(): SleepTrackerSettings {
  const raw = Storage.get<any>(SETTINGS_KEY)
  if (raw == null) return DEFAULT_SETTINGS
  if (typeof raw === "string") {
    try {
      return normalizeSettings(JSON.parse(raw))
    } catch {
      return DEFAULT_SETTINGS
    }
  }
  return normalizeSettings(raw)
}

export function saveSleepTrackerSettings(settings: SleepTrackerSettings): SleepTrackerSettings {
  const normalized = normalizeSettings(settings)
  Storage.set(SETTINGS_KEY, normalized)
  return normalized
}

export const SLEEP_GOAL_OPTIONS = [
  6 * 60,
  6.5 * 60,
  7 * 60,
  7.5 * 60,
  8 * 60,
  8.5 * 60,
  9 * 60,
  9.5 * 60,
  10 * 60,
].map((value) => Math.round(value))
