import type { DeviceSession } from "rsd-sdk"
import { tr } from "../../core/i18n"
import { isScriptingItself } from "../../kit/apps"
import { processBundleId, processInfo, type ProcessSample } from "../../kit/processes"
import { sameProcess } from "../../kit/processTrend"
import { api } from "../runtime"
import { lookupUserApp, processAppIndex } from "./installer"

export async function userProcessId(session: DeviceSession, target: ProcessSample) {
  if (!target.isApplication || !Number.isSafeInteger(target.pid) || target.pid <= 1) return
  const id = target.bundleId ?? processBundleId(target, await processAppIndex(session))
  if (!id || /^com\.apple\./i.test(id) || isScriptingItself({ name: target.name, bundleId: id })) return
  const app = await lookupUserApp(session, id)
  if (!app || isScriptingItself(app) || !app.executable || app.executable !== target.name) return
  return id
}

// Recheck the current user app and PID after confirmation. Never target a PID
// based on a display name, a cached icon match, or a stale ranking row alone.
export async function endUserProcess(session: DeviceSession, target: ProcessSample, id: string, active: () => boolean) {
  const changed = () => new Error(tr("无法确认进程身份，已取消操作。"))
  if (!active() || await userProcessId(session, target) !== id || !active()) throw changed()
  const client = await api.DvtClient.open(session)
  try {
    const control = await client.processControl()
    const info = await client.deviceInfo()
    const current = (await info.runningProcesses()).find(item => Number(item.pid) === target.pid)
    if (!current) throw changed()
    const row = processInfo(current)
    if (!row.isApplication || !sameProcess(target, { ...row, pid: Number(current.pid) })
      || (row.bundleId && row.bundleId !== id) || (target.startedAt !== undefined && row.startedAt !== target.startedAt)
      || !active() || await control.pidForBundleId(id) !== target.pid || !active()) throw changed()
    await control.kill(target.pid)
  } finally {
    await client.close()
  }
}
