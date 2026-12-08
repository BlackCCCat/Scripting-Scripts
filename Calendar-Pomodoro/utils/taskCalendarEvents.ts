import { resolveTaskCalendar } from "./calendarBinding";
import type { Task } from "../types";

function normalizeText(value: string | null | undefined): string {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

export function isSameTaskRecord(event: CalendarEvent, task: Task): boolean {
  // 日历 ID 缺失时退化到标题匹配，保持统计页原有的兼容行为。
  const eventCalendarId = String(event.calendar?.identifier ?? "");
  const eventTitle = normalizeText(event.title);
  const taskTitle = normalizeText(task.name);
  if (!taskTitle || eventTitle !== taskTitle) return false;
  if (!task.calendarId) return true;
  return !eventCalendarId || eventCalendarId === task.calendarId;
}

export async function loadTaskEventsInRange(
  task: Task,
  start: Date,
  end: Date,
): Promise<CalendarEvent[]> {
  const calendar = await resolveTaskCalendar(task);
  if (!calendar) return [];
  const events = await CalendarEvent.getAll(start, end);
  return (events ?? []).filter((event) => isSameTaskRecord(event, { ...task, calendarId: calendar.identifier }));
}
