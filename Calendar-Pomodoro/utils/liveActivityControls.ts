import { LiveActivity, Notification } from "scripting";
import type { Task, TimerActivityState } from "../types";
import type { TimerSession } from "./session";
import { ACTIVITY_NAME, activityState, changeSessionPhase, saveCompletedSession } from "./activityControl";

const SNAPSHOT_KEY = "calendar-pomodoro:live-control-snapshot";
const HANDLER_KEY = "calendar-pomodoro:live-control-handler";
const STALE_MS = 24 * 60 * 60 * 1000;

export type LiveControlAction = "pause" | "resume" | "stop" | "cancel";
export type LiveControlSnapshot = {
  runId: string;
  task: Task;
  session: TimerSession;
  note: string;
  phase: "running" | "paused" | "saving" | "stopped" | "cancelled";
  updatedAt: number;
  // 只在计时状态切换时递增。编辑笔记、更新活动 ID 不应使待处理的操作失效。
  phaseVersion?: number;
  savingId?: string;
  savedSegmentEnds?: Record<number, number>;
};

export function loadControlSnapshot(): LiveControlSnapshot | null {
  return Storage.get<LiveControlSnapshot>(SNAPSHOT_KEY, { shared: true });
}

function saveControlSnapshot(snapshot: LiveControlSnapshot): void {
  const previous = loadControlSnapshot();
  const updatedAt = Math.max(snapshot.updatedAt, (previous?.updatedAt ?? 0) + 1);
  const samePhase = previous?.runId === snapshot.runId && previous.phase === snapshot.phase;
  const phaseVersion = samePhase ? previous.phaseVersion ?? previous.updatedAt : updatedAt;
  if (!Storage.set(SNAPSHOT_KEY, { ...snapshot, updatedAt, phaseVersion }, { shared: true })) {
    throw new Error("实时活动会话同步失败");
  }
}

export function publishControlSession(task: Task, session: TimerSession, note: string, allowTransition = false): boolean {
  const previous = loadControlSnapshot();
  const runId = String(session.sessionStartAt);
  if (previous?.runId === runId && (previous.phase === "saving" || previous.phase === "stopped" || previous.phase === "cancelled")) return false;
  if (previous?.runId === runId && !allowTransition && previous.phase !== (session.paused ? "paused" : "running")) return false;
  saveControlSnapshot({
    // 暂停、最小化等回调可能仍持有旧笔记。已有会话只由显式编辑更新笔记。
    runId, task, session, note: previous?.runId === runId ? previous.note : note,
    phase: session.paused ? "paused" : "running",
    updatedAt: Date.now(),
    ...(previous?.runId === runId ? { savedSegmentEnds: previous.savedSegmentEnds } : {}),
  });
  return true;
}

export function cancelControlSession(runId: string): boolean {
  const current = loadControlSnapshot();
  if (current?.runId !== runId || (current.phase !== "running" && current.phase !== "paused")) return false;
  saveControlSnapshot({
    ...current, phase: "cancelled", note: "", updatedAt: Date.now(),
    session: { ...current.session, running: false, paused: false },
  });
  return true;
}

export function saveControlNote(runId: string, note: string): boolean {
  const current = loadControlSnapshot();
  if (current?.runId !== runId || (current.phase !== "running" && current.phase !== "paused")) return false;
  if (current.note !== note) saveControlSnapshot({ ...current, note, updatedAt: Date.now() });
  return true;
}

// 页面和实时活动共用本机写入保护。编辑期间若已暂停、取消或停止，不再提交旧会话。
export async function saveControlTimer(opening: LiveControlSnapshot, at: number, editedNote?: string | null) {
  const current = loadControlSnapshot();
  if (current?.runId !== opening.runId || current.phase !== opening.phase ||
      current.phaseVersion !== opening.phaseVersion || (current.phase !== "running" && current.phase !== "paused")) return null;

  const note = editedNote == null || editedNote === opening.note ? current.note : editedNote;
  const savingId = UUID.string();
  saveControlSnapshot({ ...current, note, phase: "saving", savingId, updatedAt: Date.now() });
  function owned() {
    const latest = loadControlSnapshot();
    if (latest?.runId !== opening.runId || latest.phase !== "saving" || latest.savingId !== savingId) {
      throw new Error("本次计时已由其他窗口处理");
    }
    return latest;
  }
  try {
    const result = await saveCompletedSession(current.task, current.session, note, at, {
      savedSegmentEnds: current.savedSegmentEnds,
      beforeSegmentSave: owned,
      onSegmentSaved(index, endAt) {
        const latest = owned();
        saveControlSnapshot({ ...latest, savedSegmentEnds: { ...latest.savedSegmentEnds, [index]: endAt }, updatedAt: Date.now() });
      },
    });
    const latest = owned();
    saveControlSnapshot({
      ...latest, phase: "stopped", savingId: undefined, updatedAt: Date.now(),
      session: { ...latest.session, running: false, paused: false },
    });
    return result;
  } catch (error) {
    // 保留完成笔记和已保存的分段，重试只写缺少的部分。
    const latest = loadControlSnapshot();
    if (latest?.savingId === savingId) {
      saveControlSnapshot({ ...latest, phase: current.phase, savingId: undefined, updatedAt: Date.now() });
    }
    throw error;
  }
}

export function loadControlHandlerId(): string | null {
  return Storage.get<string>(HANDLER_KEY, { shared: true });
}

export function saveControlHandlerId(id: string): void {
  if (!Storage.set(HANDLER_KEY, id, { shared: true })) throw new Error("实时活动控制通道保存失败");
}

export function clearControlHandlerId(id: string): void {
  if (loadControlHandlerId() === id) Storage.remove(HANDLER_KEY, { shared: true });
}

async function endControlActivity(snapshot: LiveControlSnapshot): Promise<void> {
  const { activityId } = snapshot.session;
  if (!activityId) return;
  try {
    const activity = await LiveActivity.from<TimerActivityState>(activityId, ACTIVITY_NAME);
    if (!activity || !await activity.end(activityState(snapshot.task, snapshot.session, Date.now()), { dismissTimeInterval: 0 })) {
      throw new Error("未能结束实时活动");
    }
    const latest = loadControlSnapshot();
    if (latest?.runId === snapshot.runId && latest.session.activityId === activityId) {
      saveControlSnapshot({ ...latest, session: { ...latest.session, activityId: undefined } });
    }
  } catch (error) {
    // Preserve the ID for cleanup when the main script next restores this session.
    console.warn("[Calendar Pomodoro] 计时已结束，实时活动清理失败", error);
  }
}

export async function controlWithoutMain(action: LiveControlAction, runId: string, requestedAt = Date.now()): Promise<void> {
  const snapshot = loadControlSnapshot();
  if (!snapshot || snapshot.runId !== runId) throw new Error("计时会话已变更");
  if (snapshot.phase === "saving") throw new Error("正在保存计时，请稍后");
  if (snapshot.phase === "stopped" || snapshot.phase === "cancelled") {
    if (action === "stop" || action === "cancel") await endControlActivity(snapshot);
    return;
  }
  const now = Math.min(Date.now(), Math.max(snapshot.phaseVersion ?? snapshot.updatedAt, requestedAt));
  const session = snapshot.session;

  if (action === "pause" || action === "resume") {
    if (action === "pause" && snapshot.phase === "paused") return;
    if (action === "resume" && snapshot.phase === "running") return;
    if (snapshot.phase !== (action === "pause" ? "running" : "paused")) throw new Error("当前状态无法执行此操作");
    const activityId = session.activityId;
    const nextSession = changeSessionPhase(session, action === "pause", now);
    const phase = action === "pause" ? "paused" : "running";
    saveControlSnapshot({ ...snapshot, session: nextSession, phase, updatedAt: Date.now() });
    // Mac 没有实时活动；iPhone 的活动即使被系统移除，也不能阻止计时状态切换。
    if (activityId) {
      try {
        const activity = await LiveActivity.from<TimerActivityState>(activityId, ACTIVITY_NAME);
        const latest = loadControlSnapshot();
        if (latest?.runId !== runId || latest.phase !== phase) return;
        const time = Date.now();
        if (!await activity?.update(activityState(snapshot.task, nextSession, time), { staleDate: time + STALE_MS })) {
          console.warn("计时已更新，实时活动未能刷新");
        }
      } catch (error) { console.warn("实时活动更新失败", error); }
    }
    const latest = loadControlSnapshot();
    if (latest?.runId !== runId || latest.phase !== phase) return;
    if (action === "pause") {
      try { await Notification.removeAllPendingsOfCurrentScript(); }
      catch (error) { console.warn("暂停后清理通知失败", error); }
    }
    if (action === "resume" && snapshot.task.useNotification && (snapshot.task.notificationIntervalMinutes ?? 0) > 0) {
      const Trigger = (globalThis as any).TimeIntervalNotificationTrigger;
      if (Trigger) {
        try { await Notification.schedule({
          title: snapshot.task.name, body: "计时提醒", threadIdentifier: ACTIVITY_NAME,
          interruptionLevel: "active",
          trigger: new Trigger({ timeInterval: snapshot.task.notificationIntervalMinutes! * 60, repeats: true }),
        }); } catch (error) { console.warn("继续后安排通知失败", error); }
      }
    }
    return;
  }

  if (action === "stop") {
    if (!await saveControlTimer(snapshot, now)) return;
  } else if (!cancelControlSession(runId)) return;

  const ended = loadControlSnapshot();
  if (ended?.runId !== runId) return;
  try { await Notification.removeAllPendingsOfCurrentScript(); }
  catch (error) { console.warn("结束后清理通知失败", error); }
  await endControlActivity(ended);
}
