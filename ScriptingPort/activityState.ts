import { LiveActivity } from "scripting"
import { markLocationRestored } from "./currentLocation"
import { activityName, ScriptingPortActivity, type ActivityState } from "./live_activity"
import { formatPoint } from "./locations"
import { deviceArgs, modes, sameDeviceID, withTeleport, type Config, type Device, type Point, type Session } from "./teleport"

interface ActivityRecord {
  state: ActivityState
  config: Config
  device: Device
  sessionID: string
  point: Point
  activityID?: string
}

const recordsKey = "scriptingPort.activities.v1"
const lastRestoreKey = "scriptingPort.activities.lastRestore"

function records(): ActivityRecord[] {
  return Storage.get<ActivityRecord[]>(recordsKey) ?? []
}

function storeRecords(items: ActivityRecord[]) {
  if (!Storage.set(recordsKey, items)) {
    throw new Error("无法保存灵动岛恢复记录。")
  }
}

function store(record: ActivityRecord) {
  storeRecords([...records().filter(item => item.state.token !== record.state.token), record])
}

function forget(token: string) {
  storeRecords(records().filter(item => item.state.token !== token))
}

export function lastActivityRestore() {
  return Storage.get<{ time: number; deviceID: string }>(lastRestoreKey)
}

function attach(id?: string) {
  return id ? LiveActivity.from<ActivityState>(id, activityName) : Promise.resolve(null)
}

export async function syncActivity(config: Config, device: Device, session: Session, point: Point) {
  const id = session.session_id || (session.pid ? `pid-${session.pid}` : "")
  if (!id || Device.isMac) return
  const existing = records().find(item => item.sessionID === id && sameDeviceID(item.device.id, device.id))
  if (existing?.state.ended) return
  const state: ActivityState = {
    token: existing?.state.token || UUID.string(),
    place: point.name || formatPoint(point),
    icon: point.icon || existing?.state.icon || "mappin.and.ellipse",
    mode: modes[config.mode],
    startedAt: existing?.state.startedAt || (session.started_at ? session.started_at * 1000 : Date.now()),
    narrowIsland: Device.hardwareModel === "iPhone19,4",
  }
  const old = records().filter(item => sameDeviceID(item.device.id, device.id) && item.sessionID !== id)
  for (const item of old) await endActivityRecord(item).catch(console.warn)
  if (existing && !records().some(item => item.state.token === state.token && !item.state.ended)) return
  const record = { state, config, device, sessionID: id, point, activityID: existing?.activityID }
  store(record)
  const active = await attach(record.activityID)
  if (active && await active.update(state)) return
  if (!await LiveActivity.areActivitiesEnabled()) return
  if (!records().some(item => item.state.token === state.token && !item.state.ended)) return
  const created = ScriptingPortActivity()
  if (!await created.start(state)) return
  const latest = records().find(item => item.state.token === state.token)
  if (latest && !latest.state.ended) store({ ...latest, activityID: created.activityId })
  else await endActivityRecord({ ...record, activityID: created.activityId })
}

async function endActivityRecord(record: ActivityRecord) {
  const state = { ...record.state, ended: true, restoreFailed: false }
  if (!record.state.ended) store({ ...record, state })
  const active = await attach(record.activityID)
  const ended = await active?.end(state, { dismissTimeInterval: 0 })
  if (record.activityID && await isActivityStillVisible(record.activityID, !!ended)) {
    await active?.update(state).catch(console.warn)
    throw new Error("位置模拟已结束，实时活动仍待移除。")
  }
  forget(state.token)
}

async function isActivityStillVisible(activityID: string, ending: boolean) {
  if (!(await LiveActivity.getAllActivitiesIds()).includes(activityID)) return false
  if (!ending || typeof LiveActivity.waitForDismissal !== "function") return !ending
  const result = await LiveActivity.waitForDismissal(activityID, { timeoutMs: 1500 })
  return result !== "dismissed" && (await LiveActivity.getAllActivitiesIds()).includes(activityID)
}

async function dismissActivities(items: ActivityRecord[], allowOrphans: boolean) {
  const failed: ActivityRecord[] = []
  for (const item of items) {
    await endActivityRecord(item).catch(() => { failed.push(item) })
  }
  // An older script could discard the ID even when the OS still showed the activity.
  if ((allowOrphans || failed.length) && typeof LiveActivity.waitForDismissal === "function" &&
      (await LiveActivity.getAllActivitiesIds()).length > 0 && !records().some(item => !item.state.ended)) {
    const ended = await LiveActivity.endAllActivities({ scope: "currentScript", dismissTimeInterval: 0 })
    for (const record of failed) {
      if (record.activityID && !await isActivityStillVisible(record.activityID, ended)) forget(record.state.token)
    }
  }
  if (failed.some(record => records().some(item => item.state.token === record.state.token))) {
    throw new Error("位置模拟已结束，实时活动仍待移除。")
  }
}

export async function endActivitiesFor(device: Device, allowOrphans = true) {
  if (Device.isMac) return
  const items = records().filter(record => sameDeviceID(record.device.id, device.id))
  await dismissActivities(items, allowOrphans)
}

export async function restoreFromActivity(token: string): Promise<{ name: string; id: string }> {
  const record = records().find(item => item.state.token === token)
  if (!record) throw new Error("这个实时活动没有可恢复的会话。可回地图重新读取会话。")
  if (!record.state.ended) {
    const time = await withTeleport(record.config, async run => {
      const requestedAt = Date.now()
      await run(["clear", ...deviceArgs(record.config, record.device), "--session-id", record.sessionID])
      return requestedAt
    })
    markLocationRestored(record.point, time)
    Storage.set(lastRestoreKey, { time: Date.now(), deviceID: record.device.id })
  }
  await dismissActivities([record], !record.state.ended)
  return { name: record.device.name, id: record.device.id }
}

export async function showActivityRestoreFailure(token: string) {
  const record = records().find(item => item.state.token === token)
  if (!record || record.state.ended) return
  const activity = await attach(record.activityID)
  await activity?.update({ ...record.state, restoreFailed: true })
}
