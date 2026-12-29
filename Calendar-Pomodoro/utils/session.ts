// 一段连续的专注时间，不含暂停。
export type TimerSessionSegment = {
  startAt: number
  endAt: number
}

// 计时会话持久化结构（用于恢复 UI 状态）
export type TimerSession = {
  taskId: string
  sessionStartAt: number
  segmentStartAt?: number
  accumulatedMs: number
  segments?: TimerSessionSegment[]
  running: boolean
  paused: boolean
  countdownSeconds?: number
  activityId?: string
}

const LOCAL_SESSION = "calendar-pomodoro:local-session"

// 本机恢复沿用原有键，不再读取可能属于另一台设备的 session.json。
export function loadSession(): TimerSession | null {
  return Storage.get<{ session: TimerSession | null }>(LOCAL_SESSION)?.session ?? null
}

export function saveSession(session: TimerSession | null): void {
  if (!Storage.set(LOCAL_SESSION, { session })) throw new Error("无法在本机保存计时会话")
}
