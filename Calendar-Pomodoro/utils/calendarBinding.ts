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

export function rememberTaskCalendar(task: Task) {
  Storage.set(localKey(task), task.calendarId)
}

export function matchTaskCalendar(task: Task, calendars: Calendar[]): Calendar | undefined {
  const localId = Storage.get<string>(localKey(task))
  const confirmed = localId && calendars.find(calendar => calendar.identifier === localId)
  if (confirmed) return confirmed
  const exact = calendars.find(calendar => calendar.identifier === task.calendarId)
  if (exact) return exact
  const normalize = (value: string | undefined) => value?.normalize("NFC").trim().toLowerCase()
  const account = normalize(task.calendarSourceTitle)
  const title = normalize(task.calendarTitle)
  if (!account || !title || !task.calendarSourceType || task.calendarSourceType === "local") return undefined
  const matches = calendars.filter(calendar =>
    calendar.source?.type === task.calendarSourceType &&
    normalize(calendar.source.title) === account && normalize(calendar.title) === title)
  return matches.length === 1 ? matches[0] : undefined
}

export async function resolveTaskCalendar(task: Task) {
  return matchTaskCalendar(task, await Calendar.forEvents())
}
