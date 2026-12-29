export type TaskDurationCache = Record<string, number>

const DURATIONS_KEY = "calendar-pomodoro:task-durations"

// 仅作首页首屏缓存，实际累计时长仍以本机匹配到的日历为准。
export function loadTaskDurationsCache(): TaskDurationCache {
  return Storage.get<TaskDurationCache>(DURATIONS_KEY) ?? {}
}

export function saveTaskDurationsCache(cache: TaskDurationCache): void {
  if (!Storage.set(DURATIONS_KEY, cache)) throw new Error("无法保存任务时长缓存")
}
