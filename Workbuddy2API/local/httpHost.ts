import { authProblem, classifyAuth, type AuthFailure } from "./auth"
import { modelLimit } from "./modelLimit"
import { newDiagnosticTrace, type DiagnosticFields, type DiagnosticTrace } from "./diagnostics"
import { accountRotationEnabled, accounts, apiModels, fixedAccountUid, modelCatalog, modelCatalogNeedsRefresh, modelLocks, recordRequest, setModelLock, updateAccount, type RequestRecord } from "./store"
import { freshCredential, refreshModelCatalog, chatBase, chatHeaders, verifyAuthFailure } from "./upstream"

let catalogRefresh: Promise<unknown> | null = null
function ensureModelCatalog(): Promise<unknown> {
  if (!catalogRefresh) catalogRefresh = refreshModelCatalog().finally(() => { catalogRefresh = null })
  return catalogRefresh
}

const coolUntil = new Map<string, number>()
const exhaustedUntil = new Map<string, { until: number; at: number }>()
const lastPicked = new Map<string, string>()

function diagnosticAccount(uid: string, pool: ReturnType<typeof accounts>) {
  const index = pool.findIndex(item => item.uid === uid)
  const account = pool[index]
  const chars = Array.from(account?.nickname ?? "").filter(char => /[\p{L}\p{N}]/u.test(char))
  const masked = chars.length ? `${chars[0]}***${chars.length > 1 ? chars.at(-1) : ""}` : "未命名"
  return { account: index >= 0 ? `#${index + 1} ${masked}` : "已删除账号", site: account?.site === "cn" ? "国内" : "国际", uidSuffix: uid.length > 4 ? uid.slice(-4) : "****" }
}

function hardCredit(status: number, detail: string): boolean {
  if (status === 402 || /"code"\s*:\s*"?14018"?(?=\s*[,}])/i.test(detail)) return true
  return status !== 429 && /insufficient credits?|no credits?|credits? exhausted|out of credits?|quota (?:exceeded|exhausted)|payment required|积分不足|额度不足|余额不足|积分用完|额度用尽|没有积分/i.test(detail)
}

function markExhausted(uid: string) {
  const now = Date.now()
  const china = new Date(now + 8 * 3_600_000)
  let until = Date.UTC(china.getUTCFullYear(), china.getUTCMonth(), china.getUTCDate(), 4) - 8 * 3_600_000
  if (until <= now) until += 86_400_000
  exhaustedUntil.set(uid, { until, at: now })
}

function candidates(model: string, preferredUid = ""): string[] {
  const realm = model.startsWith("global:") ? "global" : model.startsWith("cn:") ? "cn" : ""
  const bareModel = model.replace(/^(cn|global):/, "")
  const now = Date.now()
  const locked = new Set(modelLocks().filter(item => item.model === bareModel).map(item => item.uid))
  const listed = modelCatalog().filter(item => item.id === bareModel && (!realm || item.realm === realm))
  const eligible = listed.length ? new Set(listed.flatMap(item => item.uids)) : null
  const pool = accounts().filter(item => item.enabled !== false &&
    (!realm || realm === "cn" && item.site === "cn" || realm === "global" && item.site !== "cn") &&
    (!eligible || eligible.has(item.uid)))
  if (!accountRotationEnabled()) {
    const fixed = fixedAccountUid()
    const account = accounts().find(item => item.uid === fixed)
    if (!account) throw new Error("固定账号不存在，请在更多页面重新选择")
    if (account.enabled === false) throw new Error("固定账号已停用，请在账号页面启用")
    const issue = authProblem(account, now)
    if (issue) throw new Error(issue)
    if (!pool.some(item => item.uid === fixed)) throw new Error("固定账号不支持该模型或账号区域")
    const exhausted = exhaustedUntil.get(fixed)
    if (exhausted && (exhausted.until <= now || (account.updatedAt ?? 0) > exhausted.at && (account.credits ?? 0) > 0)) exhaustedUntil.delete(fixed)
    if (account.credits === 0 || exhaustedUntil.has(fixed)) throw new Error("固定账号额度已用尽")
    if (locked.has(fixed)) throw new Error("固定账号的该模型正在限流")
    if ((coolUntil.get(fixed) ?? 0) >= now) throw new Error("固定账号暂时受到上游限流")
    return [fixed]
  }
  const start = pool.findIndex(item => item.uid === lastPicked.get(model)) + 1
  const available = [...pool.slice(start), ...pool.slice(0, start)].filter(item => {
    const exhausted = exhaustedUntil.get(item.uid)
    if (exhausted && (exhausted.until <= now || (item.updatedAt ?? 0) > exhausted.at && (item.credits ?? 0) > 0)) exhaustedUntil.delete(item.uid)
    return !authProblem(item, now) && item.credits !== 0 && !exhaustedUntil.has(item.uid)
      && (coolUntil.get(item.uid) ?? 0) < now && !locked.has(item.uid)
  }).map(item => item.uid)
  if (!available.length && pool.length && pool.every(item => authProblem(item, now))) throw new Error(authProblem(pool[0], now))
  if (preferredUid && available.includes(preferredUid)) return [preferredUid, ...available.filter(uid => uid !== preferredUid)]
  return available
}

function retryAfterError(uid: string, bareModel: string, status: number, detail: string): boolean {
  const lock = modelLimit(detail)
  if (lock) { setModelLock(uid, bareModel, lock.until, lock.reason, lock.estimated); return true }
  if (hardCredit(status, detail)) { markExhausted(uid); return true }
  if (status === 429 || status >= 500) { coolUntil.set(uid, Date.now() + 60_000); return true }
  return false
}

export type ChatAttempt = { uid: string; retryModel: string; conversationId: string; thinking: boolean }
type Exchange = { abort: AbortController; reader?: ReadableStreamDefaultReader<Data> }
export type TraceEvent = ["start"] | ["setRequest", string, string] | ["setChat", string, boolean]
  | ["mark", string, DiagnosticFields?] | ["finish", "ok" | "error" | "closed", number?]

// 作业只传请求体和账号标识。凭据、上游地址和请求头始终由主脚本控制。
export function createHttpHost() {
  const exchanges = new Map<number, Exchange>()
  const traces = new Map<string, DiagnosticTrace>()
  function release(id: number) {
    const exchange = exchanges.get(id)
    if (!exchange) return
    exchanges.delete(id)
    // 主动中止交给 AbortSignal，避免与原生流完成回调重复关闭。
    exchange.abort.abort()
    try { exchange.reader?.releaseLock() } catch { }
  }
  const operations = {
    trace(id: string, event: TraceEvent) {
      if (event[0] === "start") {
        const trace = newDiagnosticTrace()
        if (trace) traces.set(id, trace)
        return
      }
      const trace = traces.get(id)
      if (!trace) return
      switch (event[0]) {
        case "setRequest": trace.setRequest(event[1], event[2]); break
        case "setChat": trace.setChat(event[1], event[2]); break
        case "mark": trace.mark(event[1], event[2]); break
        case "finish": trace.finish(event[1], event[2]); traces.delete(id); break
      }
    },
    async models(traceId: string) {
      const trace = traces.get(traceId)
      if (accounts().some(item => item.enabled !== false) && modelCatalogNeedsRefresh()) {
        try { await ensureModelCatalog() }
        catch (error) { trace?.fail("models.refresh", error); if (!modelCatalog().length) throw error }
      }
      return apiModels()
    },
    route(model: string, preferred: string) {
      const rotation = accountRotationEnabled()
      const uids = candidates(model, rotation ? preferred : "")
      const pool = accounts()
      if (rotation && uids.length && uids[0] !== preferred) lastPicked.set(model, uids[0])
      return { rotation, uids, labels: uids.map(uid => diagnosticAccount(uid, pool)) }
    },
    retry: retryAfterError,
    async verifyAuthFailure(uid: string, stamp: number, kind: AuthFailure) {
      const message = await verifyAuthFailure(uid, stamp, kind)
      const state = accounts().find(item => item.uid === uid)?.auth
      const retrySeconds = state?.until ? Math.max(0, Math.ceil((state.until - Date.now()) / 1000)) : 0
      return { message, ...(retrySeconds ? { retrySeconds } : {}), ...(state?.strikes ? { strikes: state.strikes } : {}) }
    },
    record(entry: RequestRecord, stamp?: number) {
      recordRequest(entry)
      if (!entry.ok) return
      const state = accounts().find(item => item.uid === entry.uid)?.auth
      if (state?.until && state.until <= entry.at && state.stamp === stamp) updateAccount(entry.uid, { auth: undefined })
    },
    async open(id: number, attempt: ChatAttempt, traceId: string, body: Uint8Array) {
      const { uid, retryModel } = attempt
      if (retryModel && accountRotationEnabled()) lastPicked.set(retryModel, uid)
      const trace = traces.get(traceId)
      const exchange: Exchange = { abort: new AbortController() }
      exchanges.set(id, exchange)
      const signal = exchange.abort.signal
      const selected = accounts().find(item => item.uid === uid)
      if (!selected || selected.enabled === false ||
          !accountRotationEnabled() && fixedAccountUid() !== uid) throw new Error("账号配置已变更，请重新请求")
      const issue = authProblem(selected)
      if (issue) throw new Error(issue)
      trace?.mark("credential.check")
      const account = await freshCredential(uid)
      if (signal.aborted) throw new Error("客户端连接已关闭")
      trace?.mark("credential.ready")
      trace?.mark("upstream.send", { requestBytes: body.length, thinking: attempt.thinking === true })
      const response = await fetch(`${chatBase(account)}/v2/chat/completions`, {
        method: "POST", timeout: 600, signal, headers: chatHeaders(account, attempt.conversationId), body,
      })
      if (signal.aborted) throw new Error("客户端连接已关闭")
      const stamp = account.savedAt ?? 0
      if (!response.ok) {
        let detail = ""
        try { detail = (await response.text()).slice(0, 32_768) }
        catch (error) { trace?.fail("upstream.error_body", error); throw error }
        const failure = classifyAuth(response.status, detail)
        if (failure) return { status: response.status, detail: "", stamp, failure }
        return { status: response.status, detail, stamp }
      }
      exchange.reader = response.dataStream.getReader()
      return { status: response.status, stamp }
    },
    async read(id: number) {
      const reader = exchanges.get(id)?.reader
      if (!reader) throw new Error("客户端连接已关闭")
      while (true) {
        const chunk = await reader.read()
        if (chunk.done) {
          exchanges.delete(id)
          reader.releaseLock()
          return null
        }
        const bytes = chunk.value.toUint8Array()
        if (!bytes) throw new Error("上游响应解码失败")
        if (bytes.length > 12 * 1024 * 1024) throw new Error("上游响应超过 12 MB")
        if (bytes.length) return bytes
      }
    },
    release,
  }
  return {
    operations, traces,
    dispose() {
      for (const id of exchanges.keys()) release(id)
      for (const trace of traces.values()) trace.finish("closed")
      traces.clear()
    },
  }
}
