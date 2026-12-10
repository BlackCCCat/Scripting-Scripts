import { localizedAlert, t } from "./local/localization"
import { LiveActivity, Navigation, Script } from "scripting"
import { currentServiceRunId, ensureGatewayReady, gatewayState, restoreGateway, serviceAddress, stopGateway, watchGatewayIdle } from "./local/gateway"
import { currentServiceActivityId, forgetEndedServiceActivity } from "./local/serviceActivity"
import { clearPendingStop, pendingStopId, serviceActivityRef } from "./local/serviceControl"
import { migrateCredentialKeys } from "./local/store"
import { App } from "./ui/App"

// Script.onError 在旧版本不存在，注册失败时静默跳过，不影响启动
try {
  const scriptWithError = Script as typeof Script & { onError?: (handler: (error: any) => void) => void }
  if (typeof scriptWithError.onError === "function") scriptWithError.onError((error: any) => {
    const message = String(error?.message ?? error)
    // Scripting 运行时 fetch 桥接的已知问题：响应流被 cancel/error 后，原生 completion 仍会
    // 调用 controller.close()，这层异常在脚本侧无法捕获，单独归档避免与真实脚本错误混淆。
    const runtime = /^Stream is (?:closed or errored|errored)$/.test(message)
    if (runtime) console.warn("[Scripting runtime] " + message)
    const key = runtime ? "runtimeErrs" : "errs"
    const list = Storage.get(key) as string[] ?? []
    list.push([error, error?.name ?? "", error?.stack ?? ""].filter(Boolean).join("\n"))
    Storage.set(key, list.slice(-20))
  })
} catch { }

// 被 ScriptSession.call 冷启动时（Agent Provider 请求中间件）不打开界面，只保住服务句柄。
const serviceOnlyLaunch = (() => {
  try { return Script.invocation?.source === "scriptSessionCall" } catch { return false }
})()
let exiting = false

// 必须同步注册：冷启动窗口只有 10 秒，且注册后脚本不靠界面也能继续存活。
const serviceHandlerId = (() => {
  try {
    return ScriptSession.serve(async (message, _request) => {
      if (exiting) throw new Error("脚本正在退出")
      const command = message && typeof message === "object" && !Array.isArray(message)
        ? (message as { command?: unknown }).command : undefined
      if (command === "status") return { ...gatewayState(), address: serviceAddress(), runId: currentServiceRunId() }
      if (command === "ensureReady") return await ensureGatewayReady()
      throw new Error(`未知命令：${String(command ?? "")}`)
    })
  } catch (error) {
    console.warn("脚本服务未注册，可能已有实例占用", error)
    return null
  }
})()

let uiPresented = false
let activityListening = false

function watchServiceActivity() {
  if (activityListening) return
  activityListening = true
  LiveActivity.addActivityUpdateListener(onActivityUpdate)
}

function unwatchServiceActivity() {
  if (!activityListening) return
  activityListening = false
  LiveActivity.removeActivityUpdateListener(onActivityUpdate)
}

async function shutdownScript(activity?: { runId: string; activityId: string }) {
  if (exiting) return
  exiting = true
  idleWatcher.dispose()
  unwatchServiceActivity()
  try {
    if (activity) forgetEndedServiceActivity(activity.activityId)
    await stopGateway()
    if (activity) clearPendingStop(activity.runId)
  } catch (error) { console.error("HTTP 服务停止时清理失败", error) }
  finally { Script.exit() }
}

const idleWatcher = watchGatewayIdle(() => { void shutdownScript() })

const exitAfterActivityEnds = async (runId: string, activityId: string) => {
  const currentRun = currentServiceRunId()
  if (pendingStopId() !== runId || currentRun && currentRun !== runId) return
  await shutdownScript({ runId, activityId })
}

const onActivityUpdate = (detail: { id: string; state: string }) => {
  if (detail.state !== "ended" && detail.state !== "dismissed") return
  const run = currentServiceRunId()
  if (!run) return
  const ref = serviceActivityRef()
  // 共享 ref 可能已被发起停止的一方清掉，用自己的活动 id 也能认领。
  if (ref?.activityId !== detail.id && currentServiceActivityId() !== detail.id) return
  if (pendingStopId() !== run) return
  void exitAfterActivityEnds(run, detail.id)
}

const checkPendingStop = async (): Promise<boolean> => {
  const pending = pendingStopId()
  const ref = serviceActivityRef()
  const currentRun = currentServiceRunId()
  if (!pending || ref?.state.runId !== pending || currentRun && currentRun !== pending) return false
  const state = await LiveActivity.getActivityState(ref.activityId)
  if (state === "ended" || state === "dismissed") await exitAfterActivityEnds(pending, ref.activityId)
  return true
}

// 第一次展示界面。静默启动的实例被用户点开时也走这里，之后转为普通界面实例。
// 无界面实例可能拿不到窗口，展示失败时保留服务、下次 resume 再试，不要把它一起带走。
async function presentUI(): Promise<void> {
  if (uiPresented) return
  uiPresented = true
  let keepService = false
  watchServiceActivity()
  try {
    try {
      const migration = migrateCredentialKeys()
      if (migration.failed) await localizedAlert({ title: t("钥匙串迁移未完成"), message: t`${migration.failed} 条凭据未能迁移或清理，请检查 iCloud 钥匙串状态。` })
    } catch (error) {
      await localizedAlert({ title: "钥匙串暂不可用", message: error instanceof Error ? error.message : String(error) })
    }
    const stopPending = await checkPendingStop()
    if (exiting) { keepService = serviceOnlyLaunch; return }
    if (!stopPending) await restoreGateway()
    if (Script.supportsMinimization()) Script.enableMinimize(gatewayState().running)
    await Navigation.present(<App />)
  } catch (error) {
    uiPresented = false
    keepService = serviceOnlyLaunch
    console.error(keepService ? "打开界面失败，继续以服务模式运行" : "打开界面失败", error)
  } finally {
    if (!keepService) await shutdownScript()
  }
}

// 用户点开脚本时：还没有界面就先打开页面，已经最小化则走原有的恢复流程。
async function onResume(): Promise<void> {
  if (exiting || idleWatcher.check()) return
  if (!uiPresented) { await presentUI(); return }
  if (await checkPendingStop()) return
  await restoreGateway()
  if (Script.supportsMinimization()) Script.enableMinimize(gatewayState().running)
}

async function run() {
  Script.onResume(() => { void onResume() })
  if (serviceOnlyLaunch) {
    // 这里不能 Navigation.present，也不能 Script.exit：注册好的服务本身就是进程存活理由。
    if (!serviceHandlerId) { idleWatcher.dispose(); Script.exit(); return }
    // 后台实例也要响应实时活动上的停止请求（可能来自前台实例的停止入口）。
    watchServiceActivity()
    // 无界面也能静默完成钥匙串迁移，避免冷启动后读不到凭据。
    try { migrateCredentialKeys() } catch (error) { console.error("钥匙串迁移失败", error) }
    try { await ensureGatewayReady() } catch (error) { console.error("冷启动 HTTP 服务失败", error) }
    return
  }
  await presentUI()
}

void run()
