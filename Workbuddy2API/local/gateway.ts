import { ChatUpstreamError, completeChat, streamChat, type ChatRequest } from "./chat"
import { accountRotationEnabled, accounts, addressHost, fixedAccountUid, listenPort, modelCatalog, modelCatalogNeedsRefresh, modelIds, serviceEnabled, serviceIdleMinutes, serviceKeepAliveMode, setServiceEnabled, setServiceKeepAliveMode, type ServiceKeepAliveMode } from "./store"
import { refreshModelCatalog, timeOrderedId } from "./upstream"
import { endServiceActivity, showServiceActivity } from "./serviceActivity"
import { clearPendingStop, pendingStopId, requestStopOnNextRun, serviceActivityRef } from "./serviceControl"
import { HttpReply, RawHttpServer, type HttpInput } from "./rawHttp"
import { beginDiagnosticRun, endDiagnosticRun } from "./diagnostics"
import { startServiceKeepAlive, stopServiceKeepAlive } from "./serviceKeepAlive"
import { currentLanguage } from "./localization"

const LAN = "wb2api.local.lan"
let server: RawHttpServer | null = null
let runId: string | null = null
let starting: Promise<void> | null = null
let stopping: Promise<void> | null = null
let refreshingBackground: Promise<void> | null = null
let keptAlive = false
let activityActive = false
let backgroundIssue = ""
let activityIssue = ""
let lastError = ""
let externalRun = false
const listeners = new Set<() => void>()
const notify = () => { for (const listener of listeners) listener() }
// 端口上是否由别的实例（例如中间件冷启动的后台实例）在提供服务。
function setExternalRun(value: boolean) {
  if (externalRun === value) return
  externalRun = value
  notify()
}
let catalogRefresh: Promise<unknown> | null = null
function ensureModelCatalog(): Promise<unknown> {
  if (!catalogRefresh) catalogRefresh = refreshModelCatalog().finally(() => { catalogRefresh = null })
  return catalogRefresh
}

export function subscribeGateway(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function watchGatewayIdle(onIdle: () => void) {
  let timer: ReturnType<typeof setInterval> | undefined
  function check(): boolean {
    const idleSince = server?.running ? server.idleSince : null
    if (idleSince == null || starting || stopping || refreshingBackground) return false
    const minutes = serviceIdleMinutes()
    if (minutes === 0 || Date.now() - idleSince < minutes * 60_000) return false
    onIdle()
    return true
  }
  const sync = () => {
    // 定期重读设置，覆盖界面与网关处于不同脚本实例的情况。
    if (server?.running) timer ??= setInterval(check, 5_000)
    else {
      clearInterval(timer)
      timer = undefined
    }
  }
  const unsubscribe = subscribeGateway(sync)
  sync()
  return {
    check,
    dispose() {
      unsubscribe()
      clearInterval(timer)
      timer = undefined
    },
  }
}

export function lanEnabled(): boolean { return Storage.get<boolean>(LAN) === true }
export function setLanEnabled(value: boolean) {
  if (!Storage.set(LAN, value)) throw new Error("局域网设置保存失败")
  notify()
}

export function serviceDefaultHost(): string {
  if (!lanEnabled()) return "127.0.0.1"
  const interfaces = Device.networkInterfaces()
  const addresses = Object.entries(interfaces).flatMap(([name, items]) => items.filter(item => item.family === "IPv4" && !item.isInternal).map(item => ({ name, address: item.address })))
  return addresses.find(item => item.name === "en0")?.address ?? addresses[0]?.address ?? "<本机局域网 IP>"
}

export function serviceAddress(): string {
  return `http://${addressHost(serviceDefaultHost())}:${gatewayState().port}`
}

export function gatewayState() {
  return { running: server?.running === true, external: externalRun, port: server?.port ?? listenPort(), lan: lanEnabled(), keepAliveMode: serviceKeepAliveMode(), activityActive, backgroundIssue, activityIssue, lastError }
}

export type GatewayReadiness = {
  ready: boolean
  port: number
  address: string
  running: boolean
  external: boolean
  started: boolean
  detail?: string
}

const HEALTH_PROBE_TIMEOUT = 2

function readinessAddress(port: number): string {
  let host = "127.0.0.1"
  try { host = addressHost(serviceDefaultHost()) } catch { }
  return `http://${host}:${port}`
}

async function gatewayAnswersHealthCheck(port: number): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/healthz`, { method: "GET", timeout: HEALTH_PROBE_TIMEOUT })
    // 无论状态码先读完响应体，避免留下未消费的响应流。
    const text = await response.text()
    return response.ok && text.includes('"service":"WorkBuddy2API"')
  } catch { return false }
}

let ensuringReadiness: Promise<GatewayReadiness> | null = null

/**
 * 供脚本服务（Agent Provider 中间件、intent 等）调用：确认端口上已经有可用的本机 HTTP 服务。
 * 依次尝试本实例 → 端口上已有的其他实例 → 启动新实例，然后重新探活。
 */
export async function ensureGatewayReady(): Promise<GatewayReadiness> {
  if (ensuringReadiness) return ensuringReadiness
  const action = runEnsureGatewayReady()
  ensuringReadiness = action
  try { return await action } finally { ensuringReadiness = null }
}

async function runEnsureGatewayReady(): Promise<GatewayReadiness> {
  if (stopping) { try { await stopping } catch { } }
  const initialPort = server?.port ?? listenPort()
  if (server?.running) {
    server.noteRequestActivity()
    setExternalRun(false)
    return { ready: true, port: initialPort, address: readinessAddress(initialPort), running: true, external: false, started: false }
  }
  // 端口上已经有别的实例在跑时不再抢占，直接复用。
  if (await gatewayAnswersHealthCheck(initialPort)) {
    setExternalRun(true)
    return { ready: true, port: initialPort, address: readinessAddress(initialPort), running: false, external: true, started: false }
  }
  let failure = ""
  try { await startGateway() }
  catch (error) { failure = error instanceof Error ? error.message : String(error) }
  const port = server?.port ?? initialPort
  if (server?.running) {
    server.noteRequestActivity()
    setExternalRun(false)
    return { ready: true, port, address: readinessAddress(port), running: true, external: false, started: true }
  }
  if (await gatewayAnswersHealthCheck(port)) {
    setExternalRun(true)
    return { ready: true, port, address: readinessAddress(port), running: false, external: true, started: false }
  }
  setExternalRun(false)
  return { ready: false, port, address: readinessAddress(port), running: false, external: false, started: false, detail: failure || lastError || "服务启动后未通过健康检查" }
}

export function currentServiceRunId(): string | null { return server?.running ? runId : null }

const serviceActivityState = (active: boolean) => ({
  runId: runId ?? "", port: server?.port ?? listenPort(), lan: lanEnabled(), keptAlive: active, language: currentLanguage(),
})

export async function changeGatewayKeepAliveMode(mode: ServiceKeepAliveMode): Promise<void> {
  if (mode === serviceKeepAliveMode()) return
  setServiceKeepAliveMode(mode)
  if (refreshingBackground) await refreshingBackground
  if (server?.running && !stopping) await refreshBackgroundService()
  else notify()
}

async function refreshBackgroundService(update = updateBackgroundService): Promise<void> {
  if (refreshingBackground) return refreshingBackground
  const action = update()
  refreshingBackground = action
  try { await action } finally { refreshingBackground = null }
}

async function updateBackgroundService(): Promise<void> {
  if (!server?.running) return
  try {
    await startServiceKeepAlive(serviceKeepAliveMode())
    keptAlive = true
    backgroundIssue = ""
  } catch (error) {
    keptAlive = false
    backgroundIssue = error instanceof Error ? error.message : String(error)
  }
  await updateServiceActivity()
}

export async function refreshServiceActivityLanguage(): Promise<void> {
  if (refreshingBackground) await refreshingBackground
  if (server?.running && !stopping) await refreshBackgroundService(updateServiceActivity)
}

async function updateServiceActivity(): Promise<void> {
  try {
    activityActive = await showServiceActivity(serviceActivityState(keptAlive))
    activityIssue = activityActive || !keptAlive ? "" : "系统未允许显示或活动已被移除"
  } catch (error) {
    activityActive = false
    activityIssue = error instanceof Error ? error.message : String(error)
  }
  notify()
}

const errorBody = (status: number, message: string) => ({ error: { message, type: status === 401 ? "authentication_error" : status >= 500 ? "api_error" : "invalid_request_error" } })

async function handleApi(request: HttpInput, reply: HttpReply): Promise<void> {
  const trace = reply.trace
  if (request.path === "/healthz") {
    if (request.method !== "GET") return reply.json(405, errorBody(405, "仅支持 GET"))
    trace?.mark("health.check")
    return reply.json(200, { ok: true, service: "WorkBuddy2API", port: server?.port ?? listenPort(), runId: runId ?? "" })
  }
  if (request.path === "/v1/models") {
    if (request.method !== "GET") return reply.json(405, errorBody(405, "仅支持 GET"))
    try {
      trace?.mark("models.lookup")
      if (accounts().some(item => item.enabled !== false) && modelCatalogNeedsRefresh()) {
        try { await ensureModelCatalog() }
        catch (error) { trace?.fail("models.refresh", error); if (!modelCatalog().length) throw error }
      }
      const ids = modelIds(accountRotationEnabled() ? undefined : fixedAccountUid())
      trace?.mark("models.ready", { count: ids.length })
      return reply.json(200, { object: "list", data: ids.map(id => ({ id, object: "model", owned_by: id.startsWith("cn:") ? "Workbuddy" : "Workbuddy AI" })) })
    } catch (error) { trace?.fail("models.error", error); return reply.json(502, errorBody(502, error instanceof Error ? error.message : String(error))) }
  }
  if (request.path !== "/v1/chat/completions") return reply.json(404, errorBody(404, "路径不存在"))
  if (request.method !== "POST") return reply.json(405, errorBody(405, "仅支持 POST"))
  let payload: ChatRequest
  try { payload = JSON.parse(request.body) as ChatRequest }
  catch (error) { trace?.fail("chat.invalid_json", error); return reply.json(400, errorBody(400, "请求体不是有效 JSON")) }
  trace?.setChat(typeof payload?.model === "string" ? payload.model : "", payload?.stream === true)
  try {
    if (payload.stream === true) {
      await reply.startEvents()
      let heartbeatCount = 0
      const heartbeat = setInterval(() => {
        if (!reply.signal.aborted) void reply.comment()
          .then(() => trace?.mark("downstream.heartbeat", { count: ++heartbeatCount }))
          .catch(error => { if (!(error instanceof Error) || error.message !== "事件流已结束") trace?.fail("downstream.heartbeat", error) })
      }, 15_000)
      try { await streamChat(payload, events => reply.events(events), reply.signal, trace) }
      finally { clearInterval(heartbeat) }
      await reply.endEvents()
    } else await reply.json(200, await completeChat(payload, trace, reply.signal))
  } catch (error) {
    trace?.fail("gateway.error", error)
    if (reply.signal.aborted) return
    const message = error instanceof Error ? error.message : String(error)
    if (reply.headersSent) {
      await reply.event(errorBody(502, message))
      await reply.endEvents("error")
    } else {
      const status = message.includes("没有可用账号") ? 503 : error instanceof ChatUpstreamError ? 502 : 400
      await reply.json(status, errorBody(status, message))
    }
  }
}

export async function startGateway(): Promise<void> {
  if (stopping) await stopping
  if (starting) return starting
  if (server?.running) return
  const pending = pendingStopId()
  if (pending) clearPendingStop(pending)
  const action = openGateway()
  starting = action
  try { await action } finally { starting = null }
}

async function openGateway(): Promise<void> {
  const next = new RawHttpServer(handleApi)
  const port = listenPort()
  try { await next.start(port, lanEnabled()) }
  catch (error) {
    lastError = `端口 ${port}：${error instanceof Error ? error.message : String(error)}`
    notify()
    throw new Error(`HTTP 服务启动失败：${lastError}`)
  }
  try { setServiceEnabled(true) }
  catch (error) { await next.stop(); throw error }
  server = next
  runId = timeOrderedId()
  externalRun = false
  lastError = ""
  notify()
  await beginDiagnosticRun(port, lanEnabled())
  await refreshBackgroundService()
}

export async function stopGateway(): Promise<void> {
  if (stopping) return stopping
  const action = closeGateway()
  stopping = action
  try { await action } finally { stopping = null }
}

async function closeGateway(): Promise<void> {
  if (starting) { try { await starting } catch { } }
  if (refreshingBackground) { try { await refreshingBackground } catch { } }
  // 本实例没托管过服务时（例如静默实例被点开又退出），共享状态归别人管：
  // 不清服务开关、不停保活、不结束别人的实时活动。
  const owned = runId !== null || server?.running === true
  let settingsError: unknown = null
  if (owned) { try { setServiceEnabled(false) } catch (error) { settingsError = error } }
  const finalState = serviceActivityState(false)
  try { await server?.stop() }
  finally {
    server = null
    backgroundIssue = ""
    if (owned) {
      try { await stopServiceKeepAlive() }
      catch (error) { backgroundIssue = error instanceof Error ? error.message : String(error) }
    }
    keptAlive = false
    await endDiagnosticRun()
    try {
      activityIssue = await endActivityIfNotForeign(finalState) ? "" : "实时活动未能结束，重新打开脚本时会重试"
    } catch (error) { activityIssue = error instanceof Error ? error.message : String(error) }
    activityActive = false
    runId = null
    notify()
    if (activityIssue) throw new Error(activityIssue)
    if (backgroundIssue) throw new Error(`后台保活停止失败：${backgroundIssue}`)
    if (settingsError) throw settingsError
  }
}

// 别的实例（例如中间件冷启动的后台实例）占着端口时，不替它结束实时活动。
async function endActivityIfNotForeign(finalState: ReturnType<typeof serviceActivityState>): Promise<boolean> {
  if (!server?.running && !runId && await gatewayAnswersHealthCheck(finalState.port)) return true
  return endServiceActivity(finalState)
}

export async function restoreGateway(): Promise<void> {
  if (stopping) { try { await stopping } catch { }; return }
  const pending = pendingStopId()
  if (pending) {
    try {
      if (server?.running) await stopGateway()
      else setServiceEnabled(false)
      clearPendingStop(pending)
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      notify()
      return
    }
  }
  if (!serviceEnabled()) {
    if (server?.running || keptAlive || backgroundIssue) {
      try { await stopGateway() }
      catch (error) { lastError = error instanceof Error ? error.message : String(error); notify() }
      return
    }
    // 服务开关已关，但端口上可能还有后台实例在跑（中间件强制拉起过）：不替它收摊。
    if (await gatewayAnswersHealthCheck(listenPort())) { setExternalRun(true); return }
    setExternalRun(false)
    try { activityIssue = await endServiceActivity(serviceActivityState(false)) ? "" : "实时活动未能结束" }
    catch (error) { activityIssue = error instanceof Error ? error.message : String(error) }
    notify()
    return
  }
  try {
    if (server?.running) await refreshBackgroundService()
    else await startGateway()
  } catch (error) {
    const external = await gatewayAnswersHealthCheck(listenPort())
    setExternalRun(external)
    lastError = external ? "" : error instanceof Error ? error.message : String(error)
    try { if (!external) await endServiceActivity(serviceActivityState(false)) } catch { }
    notify()
  }
}

/**
 * 结束端口上由别的实例托管的服务：写停止标记后结束共享实时活动，
 * 后台实例收到活动结束事件就会停服并退出。
 */
export async function stopExternalGateway(): Promise<boolean> {
  const ref = serviceActivityRef()
  // 没有共享活动引用就没有可控的停止渠道（例如实时活动被系统禁用），保持 external 状态不变。
  if (!ref) return false
  try { await requestStopOnNextRun(ref.state.runId) }
  catch (error) { lastError = error instanceof Error ? error.message : String(error); notify(); return false }
  let ended = false
  try { ended = await endServiceActivity({ ...ref.state, keptAlive: false }) }
  catch (error) { lastError = error instanceof Error ? error.message : String(error); notify(); return false }
  if (!ended) { notify(); return false }
  setExternalRun(false)
  return true
}
