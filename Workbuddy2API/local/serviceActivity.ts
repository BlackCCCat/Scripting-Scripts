import { LiveActivity } from "scripting"
import { SERVICE_ACTIVITY_NAME, ServiceLiveActivity, type ServiceActivityState } from "../live_activity"
import { clearServiceActivityRef, saveServiceActivityRef, serviceActivityRef } from "./serviceControl"

const ACTIVITY_ID = "wb2api.local.service-activity-id"
const RENDERER_VERSION = "wb2api.local.service-activity-renderer"
const CURRENT_RENDERER_VERSION = 11
let activity: LiveActivity<ServiceActivityState> | null = null
let dismissed = false

async function savedActivity(): Promise<LiveActivity<ServiceActivityState> | null> {
  if (activity) return activity
  const id = Storage.get<string>(ACTIVITY_ID) ?? serviceActivityRef()?.activityId
  if (!id) return null
  try { activity = await LiveActivity.from<ServiceActivityState>(id, SERVICE_ACTIVITY_NAME) }
  catch { activity = null }
  if (!activity) {
    const status = await LiveActivity.getActivityState(id)
    if (status === "dismissed" ||
      (status === "ended" || status === null) && !(await LiveActivity.getAllActivitiesIds()).includes(id)) {
      Storage.remove(ACTIVITY_ID)
      clearServiceActivityRef(id)
    }
  }
  return activity
}

export async function showServiceActivity(state: ServiceActivityState): Promise<boolean> {
  if (Storage.get<number>(RENDERER_VERSION) !== CURRENT_RENDERER_VERSION &&
    (Storage.get<string>(ACTIVITY_ID) || serviceActivityRef())) {
    if (!await endServiceActivity({ ...state, keptAlive: false })) throw new Error("旧版实时活动未能结束")
  }
  if (!await LiveActivity.areActivitiesEnabled()) return false
  const existing = await savedActivity()
  if (existing) {
    const status = await existing.getActivityState()
    if (status === "ended") {
      if (!await endServiceActivity({ ...state, keptAlive: false })) throw new Error("旧实时活动仍显示，暂时无法重新创建")
    } else if (status === "dismissed") {
      dismissed = true
      activity = null
      Storage.remove(ACTIVITY_ID)
      if (existing.activityId) clearServiceActivityRef(existing.activityId)
    } else {
      if (!await existing.update(state)) return false
      const id = existing.activityId ?? Storage.get<string>(ACTIVITY_ID)
      if (id) saveServiceActivityRef(id, state)
      return true
    }
  }
  if (dismissed || !state.keptAlive || Storage.get<string>(ACTIVITY_ID)) return false
  const next = ServiceLiveActivity()
  if (!await next.start(state)) return false
  activity = next
  const id = next.activityId
  if (!id || !Storage.set(ACTIVITY_ID, id)) {
    await next.end({ ...state, keptAlive: false }, { dismissTimeInterval: 0 })
    activity = null
    throw new Error("实时活动 ID 保存失败")
  }
  try { saveServiceActivityRef(id, state) }
  catch (error) {
    await next.end({ ...state, keptAlive: false }, { dismissTimeInterval: 0 })
    activity = null
    Storage.remove(ACTIVITY_ID)
    throw error
  }
  Storage.set(RENDERER_VERSION, CURRENT_RENDERER_VERSION)
  return true
}

async function waitForRemoval(id: string): Promise<boolean> {
  // end() 完成时卡片可能仍在锁屏上，只有 dismissed 表示已移除。
  if (typeof LiveActivity.waitForDismissal !== "function") return true
  const result = await LiveActivity.waitForDismissal(id, { timeoutMs: 2000 })
  return result === "dismissed" || await LiveActivity.getActivityState(id) === "dismissed"
}

async function dismissActivity(id: string, state: ServiceActivityState): Promise<boolean> {
  const status = await LiveActivity.getActivityState(id)
  if (status === "dismissed") return true
  const existing = activity?.activityId === id ? activity : await LiveActivity.from<ServiceActivityState>(id, SERVICE_ACTIVITY_NAME)
  if (status === "ended" && typeof LiveActivity.waitForDismissal === "function") return waitForRemoval(id)
  if (!existing && status === null && !(await LiveActivity.getAllActivitiesIds()).includes(id)) {
    // 之前运行留下的引用可能已无法在当前进程观察。
    return !state.runId || await waitForRemoval(id)
  }
  if (!existing || !await existing.end(state, { dismissTimeInterval: 0 })) return false
  if (activity === existing) activity = null
  return waitForRemoval(id)
}

export async function endServiceActivity(finalState: ServiceActivityState): Promise<boolean> {
  dismissed = false
  const id = activity?.activityId ?? Storage.get<string>(ACTIVITY_ID) ?? serviceActivityRef()?.activityId
  if (!id) return true
  let removed = false
  try { removed = await dismissActivity(id, finalState) }
  catch (error) { console.warn("结束 HTTP 实时活动失败", error) }
  if (!removed) {
    // 仅在支持 scope 且仍属于本轮服务时补救，避免清掉其他脚本或新实例的活动。
    const ref = serviceActivityRef()
    if (typeof LiveActivity.waitForDismissal !== "function" || !finalState.runId ||
        ref?.activityId !== id || ref.state.runId !== finalState.runId) return false
    await LiveActivity.endAllActivities({ scope: "currentScript", dismissTimeInterval: 0 })
    if (!await waitForRemoval(id)) return false
  }
  forgetEndedServiceActivity(id)
  return true
}

export function forgetEndedServiceActivity(id: string): void {
  if (Storage.get<string>(ACTIVITY_ID) === id) Storage.remove(ACTIVITY_ID)
  if (activity?.activityId === id) activity = null
  clearServiceActivityRef(id)
}

// 当前实例正在展示（或最近展示过）的实时活动 id，供后台实例收到结束事件时认领。
export function currentServiceActivityId(): string | null {
  return activity?.activityId ?? Storage.get<string>(ACTIVITY_ID) ?? null
}

