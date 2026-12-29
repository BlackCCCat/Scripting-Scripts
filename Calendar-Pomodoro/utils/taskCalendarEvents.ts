import { matchTaskCalendar, resolveTaskCalendar } from "./calendarBinding";
import type { Task } from "../types";

function normalizeText(value: string | null | undefined): string {
  return String(value ?? "").normalize("NFC").trim().replace(/\s+/g, " ");
}

export type AggregateRecord = {
  id: string;
  taskId: string;
  taskName: string;
  startAt: Date;
  endAt: Date;
  durationMs: number;
};

// 首页和报告共用一次按季度分片的查询。只有匹配成功的任务才有资格返回 0。
export async function loadTaskHistory(tasks: Task[]) {
  const calendars = await Calendar.forEvents();
  const byTitle = new Map<string, Map<string, Task>>();
  const selected = new Map<string, Calendar>();
  const totals: Record<string, number> = {};
  const lastEvent: Record<string, number> = {};
  for (const task of tasks) {
    const calendar = matchTaskCalendar(task, calendars);
    if (!calendar) continue;
    selected.set(calendar.identifier, calendar);
    const title = normalizeText(task.name);
    const group = byTitle.get(title) ?? new Map<string, Task>();
    group.set(calendar.identifier, task);
    byTitle.set(title, group);
    totals[task.id] = 0;
  }
  const result = new Map<string, AggregateRecord>();
  if (selected.size) {
    const scope = [...selected.values()];
    const year = new Date().getFullYear();
    let cursor = new Date(year - 8, 0, 1);
    const end = new Date(year + 1, 0, 1);
    while (cursor < end) {
      const next = new Date(cursor.getFullYear(), cursor.getMonth() + 3, 1);
      const events = await CalendarEvent.getAll(cursor, next, scope);
      for (const event of events ?? []) {
        const id = event.calendar?.identifier || (scope.length === 1 ? scope[0].identifier : "");
        const task = byTitle.get(normalizeText(event.title))?.get(id);
        if (!task || result.has(event.identifier)) continue;
        const startAt = event.startDate;
        const endAt = event.endDate;
        const durationMs = endAt.getTime() - startAt.getTime();
        if (!(durationMs > 0)) continue;
        result.set(event.identifier, { id: event.identifier, taskId: task.id, taskName: task.name, startAt, endAt, durationMs });
        totals[task.id] += durationMs;
        lastEvent[task.id] = Math.max(lastEvent[task.id] ?? 0, endAt.getTime());
      }
      cursor = next;
    }
  }
  return { records: [...result.values()], totals, lastEvent };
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
  const events = await CalendarEvent.getAll(start, end, [calendar]);
  return (events ?? []).filter((event) => isSameTaskRecord(event, { ...task, calendarId: calendar.identifier }));
}
