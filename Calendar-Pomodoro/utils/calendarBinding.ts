import type { Task } from "../types"

export function calendarBinding(calendar: Calendar) {
  return {
    calendarId: calendar.identifier,
    calendarTitle: calendar.title,
    calendarSourceTitle: calendar.source?.title,
    calendarSourceType: calendar.source?.type,
  }
}

function localKey(task: Task) {
  return `calendar-binding:${JSON.stringify([task.id, task.calendarSourceType, task.calendarSourceTitle, task.calendarTitle])}`
}

export function rememberTaskCalendar(task: Task, id = task.calendarId) {
  if (id) Storage.set(localKey(task), id)
  else Storage.remove(localKey(task))
}

export function localCalendarId(task: Task) {
  return Storage.get<string>(localKey(task))
}

export function matchTaskCalendar(task: Task, calendars: Calendar[]): Calendar | undefined {
  const localId = localCalendarId(task)
  const confirmed = localId && calendars.find(calendar => calendar.identifier === localId)
  if (confirmed) return confirmed
  // 手动映射失效时不能擅自把下一次记录写进别的账户。
  if (localId && localId !== task.calendarId) return undefined
  const exact = calendars.find(calendar => calendar.identifier === task.calendarId)
  if (exact) return exact
  const normalize = (value: string | undefined) => value?.normalize("NFC").replace(/[\uFE0E\uFE0F]/g, "").trim().toLowerCase()
  const account = normalize(task.calendarSourceTitle)
  const title = normalize(task.calendarTitle)
  if (!title || task.calendarSourceType === "local") return undefined
  // 旧任务可能没有账户字段。只有候选唯一且不是本地/订阅日历时才跨设备匹配。
  const sameTitle = calendars.filter(calendar => normalize(calendar.title) === title)
  if (!account && !task.calendarSourceType && sameTitle.length !== 1) return undefined
  const matches = sameTitle.filter(calendar => {
    const source = calendar.source
    if (!source || !["calDAV", "mobileMe", "exchange"].includes(source.type)) return false
    if (account && normalize(source.title) !== account) return false
    return !task.calendarSourceType || source.type === task.calendarSourceType ||
      (account === "icloud" && source.type !== "exchange" &&
        (task.calendarSourceType === "mobileMe" || task.calendarSourceType === "calDAV"))
  })
  return matches.length === 1 ? matches[0] : undefined
}

export async function resolveTaskCalendar(task: Task) {
  return matchTaskCalendar(task, await Calendar.forEvents())
}
