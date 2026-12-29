import { Path } from "scripting"
import { getBaseDir } from "./storage"

// 全局设置结构
export type AppSettings = {
  selectedCalendarSourceIds: string[]
  selectedTaskId?: string
  themeColor: string
  useEditorForNotes: boolean
  linkAppleHealth: boolean
  releaseNotesSeenHash?: string
}

// 默认主题色：与 script.json 的 color 保持一致
export const DEFAULT_THEME_COLOR = "rgba(252, 124, 93,1)"

const SETTINGS_KEY = "calendar-pomodoro:settings"

// 默认设置
const DEFAULT_SETTINGS: AppSettings = {
  selectedCalendarSourceIds: [],
  themeColor: DEFAULT_THEME_COLOR,
  useEditorForNotes: true,
  linkAppleHealth: true,
}

// 首次升级沿用旧设置，以后各设备独立保存偏好和上次选择的任务。
export async function loadSettings(): Promise<AppSettings> {
  const saved = Storage.get<AppSettings>(SETTINGS_KEY)
  if (saved) return saved

  const localSources = Storage.get<string[]>("calendar-pomodoro:local-calendar-sources")
  const defaults = { ...DEFAULT_SETTINGS, selectedCalendarSourceIds: localSources ?? [] }
  try {
    const path = Path.join(getBaseDir(), "settings.json")
    const data = await FileManager.exists(path)
      ? JSON.parse(await FileManager.readAsString(path))
      : {}
    const selectedCalendarSourceIds = localSources ?? (Array.isArray(data?.selectedCalendarSourceIds)
      ? data.selectedCalendarSourceIds.filter((item: any) => typeof item === "string")
      : DEFAULT_SETTINGS.selectedCalendarSourceIds)
    const themeColor =
      typeof data?.themeColor === "string" && data.themeColor.trim()
        ? data.themeColor
        : DEFAULT_SETTINGS.themeColor
    const releaseNotesSeenHash =
      typeof data?.releaseNotesSeenHash === "string"
        ? data.releaseNotesSeenHash
        : undefined
    const useEditorForNotes =
      typeof data?.useEditorForNotes === "boolean"
        ? data.useEditorForNotes
        : DEFAULT_SETTINGS.useEditorForNotes
    const linkAppleHealth =
      typeof data?.linkAppleHealth === "boolean"
        ? data.linkAppleHealth
        : DEFAULT_SETTINGS.linkAppleHealth
    const selectedTaskId = typeof data?.selectedTaskId === "string" ? data.selectedTaskId : undefined
    const settings: AppSettings = {
      selectedCalendarSourceIds,
      selectedTaskId,
      themeColor,
      useEditorForNotes,
      linkAppleHealth,
      releaseNotesSeenHash,
    }
    // 读取旧文件期间，另一个窗口可能已经写入了本机设置。
    const current = Storage.get<AppSettings>(SETTINGS_KEY)
    if (current) return current
    Storage.set(SETTINGS_KEY, settings)
    return settings
  } catch {
    return defaults
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  if (!Storage.set(SETTINGS_KEY, settings)) throw new Error("无法保存本机设置")
}
