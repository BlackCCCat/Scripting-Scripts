import { authMessages, authProblem, isAuthMessage, type AuthFailure, type AuthState } from "./auth"
import { timeOrderedId } from "./requestId"
import { catalogOffer, catalogPromotions, type Offer } from "./modelPricing"
import { accounts, credential, saveCredential, saveModelCatalog, updateAccount, type Account, type Credential, type ModelEntry, type Site } from "./store"
import { beijingDateTime, creditPackages, creditSchedule, type CreditSchedule, type CreditSnapshot } from "./creditDetails"

// Keep site and client versions together: the upstream's login and chat code changes these independently.
const SITES: Record<Site, { api: string; origin: string }> = {
  cn: { api: "https://copilot.tencent.com", origin: "https://www.codebuddy.cn" },
  intl: { api: "https://www.codebuddy.ai", origin: "https://www.codebuddy.ai" },
  workbuddy: { api: "https://www.workbuddy.ai", origin: "https://www.workbuddy.ai" },
}
const LOGIN_VERSION = "2.176.0"
const LOGIN_UA = `CLI/${LOGIN_VERSION} CodeBuddy/${LOGIN_VERSION}`
const CHAT_CN = "https://www.workbuddy.cn"
const BILLING_CN = "https://www.workbuddy.cn"
const CLI_VERSION = "2.165.0"
const INTL_VERSION = "5.8.4"
const CHAT_UA: Record<Site, string> = {
  cn: `WorkBuddy/5.9.3 WorkBuddy/5.9.3 CLI/${CLI_VERSION}`,
  intl: `WorkBuddy/${INTL_VERSION} workbuddy-ai/${INTL_VERSION} CLI/${CLI_VERSION}`,
  workbuddy: `WorkBuddy/${INTL_VERSION} workbuddy-ai/${INTL_VERSION} CLI/${CLI_VERSION}`,
}

export type LoginSession = { site: Site; state: string; url: string; startedAt: number }
export class UpstreamError extends Error {
  constructor(message: string, readonly status: number, readonly code?: number, readonly invalidGrant = false) { super(message) }
}

function loginPending(error: unknown): boolean {
  return error instanceof UpstreamError
    ? error.code === 11217 || error.code === 12151 || error.status >= 500
    : error instanceof TypeError
}

async function envelope(url: string, options: { method?: string; headers?: Record<string, string>; body?: unknown; timeout?: number; require200?: boolean } = {}): Promise<any> {
  const response = await fetch(url, {
    method: options.method ?? "GET", timeout: options.timeout ?? 30,
    headers: { Accept: "application/json", "Content-Type": "application/json", ...options.headers },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  })
  const raw = await response.text()
  const invalidGrant = response.status === 401 && /\berror\s*=\s*"?invalid_grant\b/i.test(response.headers.get("WWW-Authenticate") ?? "")
  let payload: any
  try { payload = JSON.parse(raw) } catch { throw new UpstreamError(`上游返回了无法解析的内容（HTTP ${response.status}）`, response.status, undefined, invalidGrant) }
  if (!response.ok || (options.require200 && response.status !== 200) || payload?.code !== 0) {
    throw new UpstreamError(String(payload?.msg ?? payload?.message ?? `上游 HTTP ${response.status}`).slice(0, 180), response.status,
      Number(payload?.code), invalidGrant || payload?.error === "invalid_grant" || payload?.code === "invalid_grant")
  }
  return payload.data
}

function loginHeaders(site: Site): Record<string, string> {
  const origin = SITES[site].origin
  return { Origin: origin, Referer: `${origin}/`, "X-Requested-With": "XMLHttpRequest", "User-Agent": LOGIN_UA }
}

export async function beginLogin(site: Site): Promise<LoginSession> {
  const data = await envelope(`${SITES[site].api}/v2/plugin/auth/state?platform=CLI`, { method: "POST", body: {}, headers: loginHeaders(site) })
  if (typeof data?.state !== "string" || typeof data?.authUrl !== "string") throw new Error("上游未返回授权链接")
  const url = new URL(data.authUrl)
  if (url.protocol !== "https:") throw new Error("授权链接不是 HTTPS")
  if (!url.searchParams.has("version")) url.searchParams.set("version", LOGIN_VERSION)
  return { site, state: data.state, url: url.toString(), startedAt: Date.now() }
}

export async function pollLogin(session: LoginSession, expectedUid?: string): Promise<Credential | null> {
  if (Date.now() - session.startedAt > 15 * 60_000) throw new Error("授权已过期，请重新发起")
  const base = SITES[session.site].api
  let token: any
  try { token = await envelope(`${base}/v2/plugin/auth/token?state=${encodeURIComponent(session.state)}`, { headers: loginHeaders(session.site) }) }
  catch (error) {
    if (loginPending(error)) return null
    throw error
  }
  if (!token?.accessToken) return null
  let info: any
  try { info = await envelope(`${base}/v2/plugin/login/account?state=${encodeURIComponent(session.state)}`, { headers: { ...loginHeaders(session.site), Authorization: `Bearer ${token.accessToken}` } }) }
  catch (error) {
    if (loginPending(error)) return null
    throw error
  }
  if (!/^[\w-]{1,64}$/.test(info?.uid ?? "")) throw new Error("上游返回的 UID 无效")
  if (expectedUid && info.uid !== expectedUid) throw new Error(`授权账号 UID 不匹配：${info.uid}`)
  const value: Credential = {
    uid: info.uid, nickname: String(info.nickname || info.uid), site: session.site,
    domain: String(token.domain || ""), enterpriseId: String(info.enterpriseId || ""),
    accessToken: token.accessToken, refreshToken: String(token.refreshToken || ""),
    expiresAt: expiration(token, 0),
  }
  return saveCredential(value)
}

type Renewal = { snapshot: Credential; verify: boolean }
const refreshing = new Map<string, { renewal: Renewal; promise: Promise<Credential> }>()

function randomHex(bytes = 16): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), byte => byte.toString(16).padStart(2, "0")).join("")
}

function hostFrom(value: string): string {
  try { return new URL(value).hostname } catch { return value.replace(/^https?:\/\//, "").split(/[/:]/)[0] }
}

function jwtPayload(token: string): Record<string, unknown> {
  try {
    const part = token.split(".")[1]
    if (!part) return {}
    const padded = part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "=")
    return JSON.parse(atob(padded))
  } catch { return {} }
}

function jwtClaim(token: string, name: string): string {
  const value = jwtPayload(token)[name]
  return typeof value === "string" ? value : ""
}

function expiration(token: { accessToken: string; expiresIn?: unknown }, fallback: number): number {
  const ttl = Number(token.expiresIn)
  const limit = 10 * 365 * 86400
  const expires = ttl > 0 && ttl < limit ? Date.now() + ttl * 1000 : 0
  const jwt = Number(jwtPayload(token.accessToken).exp) * 1000
  return jwt > 0 && Number.isFinite(jwt) ? Math.min(jwt, expires || Infinity) : expires || fallback
}

function sameLogin(a: Credential, b: Credential): boolean {
  return a.savedAt === b.savedAt && a.accessToken === b.accessToken && a.refreshToken === b.refreshToken
}

function noteFailure(saved: Credential, reason: AuthState["reason"]): string {
  const old = accounts().find(item => item.uid === saved.uid)?.auth
  // 同一批失败只计一次。明确会话作废或账号受限时不再试用旧凭据。
  const terminal = reason === "expired" || reason === "restricted" || reason === "missing"
  if (old && authProblem({ auth: old }) && (!terminal || !old.until)) return authMessages[old.reason]
  const strikes = reason === "rejected" ? (old?.strikes ?? 0) + 1 : 0
  if (strikes >= 3) reason = "expired"
  const backoff = Math.min((old?.backoff ?? 0) + 1, 5)
  const delay = reason === "rejected" ? 5_000 : Math.min(600_000, 60_000 * 2 ** (backoff - 1))
  const until = terminal || reason === "expired" ? undefined : Date.now() + delay
  updateAccount(saved.uid, { auth: { reason, stamp: saved.savedAt ?? 0, strikes, backoff, until } })
  return authMessages[reason]
}

function refreshFailure(error: unknown): AuthState["reason"] {
  if (error instanceof UpstreamError) {
    if (error.status >= 500 || error.status === 429) return "unknown"
    if (error.code === 11140) return "restricted"
    if (error.code === 12153 || /offline user session not found/i.test(error.message)) return "expired"
    if (error.invalidGrant || /\binvalid_grant\b/i.test(error.message)) return "rejected"
  }
  return "unknown"
}

async function renew(renewal: Renewal): Promise<Credential> {
  const saved = renewal.snapshot
  const uid = saved.uid
  let data
  try {
    const base = chatBase(saved)
    data = await envelope(`${base}/v2/plugin/auth/token/refresh`, {
      method: "POST", body: {}, headers: {
        Accept: "application/json, text/plain, */*", Authorization: `Bearer ${saved.accessToken}`,
        "X-Requested-With": "XMLHttpRequest", "X-Request-ID": randomHex(),
        "X-Refresh-Token": saved.refreshToken, "X-User-Id": uid, "X-Domain": hostFrom(base),
        "X-Product": "SaaS", "User-Agent": CHAT_UA[saved.site],
        "X-Auth-Refresh-Source": "plugin", ...(saved.enterpriseId ? { "X-Enterprise-Id": saved.enterpriseId } : {}),
      },
    })
    if (typeof data?.accessToken !== "string" || !data.accessToken.trim()) throw new Error(authMessages.unknown)
  } catch (error) {
    const current = credential(uid)
    if (!current || !sameLogin(saved, current)) throw new Error(authMessages.changed)
    throw new Error(noteFailure(saved, refreshFailure(error)))
  }
  // 网络往返期间可能重新登录、收到 iCloud 新凭据或删除账号。
  const current = credential(uid)
  if (!current || !sameLogin(saved, current)) throw new Error(authMessages.changed)
  const item = accounts().find(item => item.uid === uid)
  if (!item) throw new Error(authMessages.changed)
  const state = item.auth
  if (state && !state.until) throw new Error(authMessages[state.reason])
  const expiresAt = expiration(data, saved.expiresAt)
  const next = saveCredential({ ...saved, accessToken: data.accessToken,
    refreshToken: data.refreshToken || saved.refreshToken, domain: data.domain || saved.domain, expiresAt }, "refresh")
  if (renewal.verify) noteFailure(next, "renewed")
  else if (state) updateAccount(uid, { auth: undefined })
  return next
}

async function refreshCredential(saved: Credential, verify: boolean): Promise<Credential> {
  const uid = saved.uid
  if (!saved.refreshToken) throw new Error(noteFailure(saved, "missing"))
  const pending = refreshing.get(uid)
  if (pending && sameLogin(pending.renewal.snapshot, saved)) {
    pending.renewal.verify ||= verify
    return pending.promise
  }
  const renewal = { snapshot: saved, verify }
  const promise = renew(renewal)
  refreshing.set(uid, { renewal, promise })
  try { return await promise }
  finally { if (refreshing.get(uid)?.promise === promise) refreshing.delete(uid) }
}

export async function freshCredential(uid: string): Promise<Credential> {
  const saved = credential(uid)
  if (!saved) throw new Error("账号凭据不存在，请重新登录")
  const item = accounts().find(item => item.uid === uid)
  if (item?.auth && item.auth.stamp !== (saved.savedAt ?? 0)) updateAccount(uid, { auth: undefined })
  else if (item?.auth && authProblem(item) && item.auth.reason !== "renewed") throw new Error(authMessages[item.auth.reason])
  const remaining = saved.expiresAt - Date.now()
  const age = Date.now() - (saved.savedAt ?? 0)
  if (remaining > 5 * 60_000 || remaining > 0 && age >= 0 && age < 60_000) return saved
  return refreshCredential(saved, false)
}

export async function verifyAuthFailure(uid: string, stamp: number, kind: AuthFailure): Promise<string> {
  if (kind === "denied") return authMessages.denied
  const saved = credential(uid)
  if (!saved || (saved.savedAt ?? 0) !== stamp) return authMessages.changed
  if (kind !== "unauthorized") return noteFailure(saved, kind)
  const state = accounts().find(item => item.uid === uid)?.auth
  if (state && authProblem({ auth: state })) return authMessages[state.reason]
  try {
    await refreshCredential(saved, true)
    return authMessages.renewed
  } catch (error) {
    if (error instanceof Error && isAuthMessage(error.message)) return error.message
    throw error
  }
}

function parseImportedCredential(raw: string, site: Site): Credential {
  let source: any
  try { source = JSON.parse(raw) } catch { throw new Error("所选钥匙串内容不是有效的凭据 JSON") }
  if (!source || typeof source !== "object" || Array.isArray(source)) throw new Error("所选钥匙串内容不是账号凭据")
  if (source.provider && source.provider !== "workBuddy") throw new Error("所选记录不是 WorkBuddy 凭据")
  const auth = source.auth && typeof source.auth === "object" ? source.auth : source
  const account = source.account && typeof source.account === "object" ? source.account : source
  const metadata = source.metadata && typeof source.metadata === "object" ? source.metadata : {}
  const knownUids = [account.uid, auth.uid, metadata.uid, source.uid].filter(value => value != null).map(value => String(value).trim())
  const accountUid = knownUids[0]
  if (!accountUid) throw new Error("所选凭据没有 UID")
  if (!/^[\w-]{1,64}$/.test(accountUid)) throw new Error("账号 UID 无效")
  for (const knownUid of knownUids) {
    if (knownUid !== accountUid) throw new Error("填写的 UID 与所选凭据不一致")
  }
  const accessToken = String(auth.accessToken ?? auth.access_token ?? "").trim()
  if (!accessToken) throw new Error("所选记录没有 Access Token")
  const refreshToken = String(auth.refreshToken ?? auth.refresh_token ?? "").trim()
  const domain = String(auth.domain ?? metadata.domain ?? "").trim()
  const region = String(metadata.region ?? source.region ?? "").trim()
  if (region && region !== (site === "cn" ? "cn" : "global")) throw new Error("选择的站点与凭据区域不一致")
  if (source.site && source.site !== site) throw new Error("选择的站点与凭据站点不一致")
  const host = hostFrom(domain).toLowerCase()
  const validHost = site === "cn" ? /^(?:[\w-]+\.)*(?:codebuddy\.cn|workbuddy\.cn|copilot\.tencent\.com)$/ :
    site === "intl" ? /^(?:[\w-]+\.)*codebuddy\.ai$/ : /^(?:[\w-]+\.)*workbuddy\.ai$/
  if (domain && !validHost.test(host)) throw new Error("选择的站点与凭据域名不一致")
  const rawExpiry = auth.expiresAt ?? auth.expires_at
  const parsedExpiry = rawExpiry == null ? 0 : typeof rawExpiry === "string" && !/^\d+$/.test(rawExpiry) ? Date.parse(rawExpiry) : Number(rawExpiry)
  if (rawExpiry != null && (!Number.isFinite(parsedExpiry) || parsedExpiry <= 0)) throw new Error("所选凭据的过期时间无效")
  const absoluteExpiry = parsedExpiry > 0 ? (parsedExpiry < 1e11 ? parsedExpiry * 1000 : parsedExpiry) : 0
  const tokenExpiry = Number(jwtPayload(accessToken).exp) * 1000
  const expiresIn = Number(auth.expiresIn ?? auth.expires_in)
  const knownExpiry = [absoluteExpiry, Number.isFinite(tokenExpiry) ? tokenExpiry : 0].filter(value => value > 0)
  const expiry = (knownExpiry.length ? Math.min(...knownExpiry) : 0)
    || (Number.isFinite(expiresIn) && expiresIn > 0 ? Date.now() + expiresIn * 1000 : Date.now() + 60 * 60_000)
  if (expiry <= Date.now()) throw new Error("所选凭据已过期，请重新授权")
  const value: Credential = {
    uid: accountUid, nickname: String(account.nickname ?? metadata.nickname ?? accountUid).trim() || accountUid,
    site, domain: domain || (site === "cn" ? "www.workbuddy.cn" : site === "intl" ? "www.codebuddy.ai" : "www.workbuddy.ai"),
    enterpriseId: String(account.enterpriseId ?? account.enterprise_id ?? metadata.enterpriseId ?? ""),
    accessToken, refreshToken, expiresAt: expiry,
  }
  return value
}

export function parseKeychainWorkBuddy(raw: string, fallbackSite: Site): Credential | null {
  let source: any
  try { source = JSON.parse(raw) } catch { return null }
  if (!source || typeof source !== "object" || Array.isArray(source) || source.provider && source.provider !== "workBuddy") return null
  const auth = source.auth && typeof source.auth === "object" ? source.auth : source
  const account = source.account && typeof source.account === "object" ? source.account : source
  const metadata = source.metadata && typeof source.metadata === "object" ? source.metadata : {}
  const domain = hostFrom(String(auth.domain ?? metadata.domain ?? "")).toLowerCase()
  const domainSite: Site | null = /(^|\.)codebuddy\.ai$/.test(domain) ? "intl" : /(^|\.)workbuddy\.ai$/.test(domain) ? "workbuddy"
    : /(^|\.)(?:codebuddy\.cn|workbuddy\.cn|copilot\.tencent\.com)$/.test(domain) ? "cn" : null
  const site: Site | null = source.site === "cn" || source.site === "intl" || source.site === "workbuddy" ? source.site : null
  const token = auth.accessToken ?? auth.access_token
  if (!(source.provider === "workBuddy" || domainSite) || !(account.uid ?? auth.uid ?? metadata.uid ?? source.uid) || typeof token !== "string" || token.trim().length < 16) return null
  const region = metadata.region ?? source.region ?? auth.realm
  const inferred = site ?? domainSite ?? (region === "cn" ? "cn" : region === "global" && fallbackSite === "cn" ? "intl" : fallbackSite)
  return parseImportedCredential(raw, inferred)
}

export function chatBase(account: Credential): string {
  if (account.site === "cn") return CHAT_CN
  if (account.domain.endsWith(".codebuddy.ai") || account.domain === "codebuddy.ai") return SITES.intl.api
  if (account.domain.endsWith(".workbuddy.ai") || account.domain === "workbuddy.ai") return SITES.workbuddy.api
  return SITES[account.site].api
}

function billingBase(account: Credential): string { return account.site === "cn" ? BILLING_CN : chatBase(account) }

function billingHeaders(account: Credential): Record<string, string> {
  return {
    Authorization: `Bearer ${account.accessToken}`, "X-Request-ID": randomHex(),
    "X-User-Id": account.uid, "X-Domain": account.domain || hostFrom(billingBase(account)),
    "User-Agent": "axios/1.16.1",
    ...(account.enterpriseId ? { "X-Enterprise-Id": account.enterpriseId, "X-Tenant-Id": account.enterpriseId } : {}),
  }
}

function billingJSON(account: Credential, path: string, method: "GET" | "POST", body?: unknown): Promise<any> {
  return envelope(`${billingBase(account)}${path}`, { method, body, headers: billingHeaders(account) })
}

function amount(value: unknown): number { const n = Number(value); return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0 }
function capacity(precise: unknown, plain?: unknown): number | undefined {
  const parse = (value: unknown) => {
    if (value == null || value === "") return undefined
    const number = Number(value)
    return Number.isFinite(number) ? Math.max(0, number) : undefined
  }
  return parse(precise) ?? parse(plain)
}

// 只读余额请求可在登录态更新后重查一次。领取、签到和聊天不经过该路径。
function balanceReader(initial: Credential): BillingRead {
  let account = initial, checked = false
  return async (path, body) => {
    const read = () => billingJSON(account, path, "POST", body)
    try { return await read() }
    catch (error) {
      if (!(error instanceof UpstreamError) || checked || error.status !== 401 && error.code !== 12153) throw error
      checked = true
      const latest = credential(account.uid)
      if (!latest || !sameLogin(account, latest)) throw new Error(authMessages.changed)
      if (refreshFailure(error) === "expired") throw new Error(noteFailure(account, "expired"))
      if (error.code === 11140 || !account.refreshToken) throw error
      const item = accounts().find(item => item.uid === account.uid)
      if (item && authProblem(item)) throw error
      account = await refreshCredential(account, false)
      return read()
    }
  }
}

export async function refreshBalance(uid: string): Promise<Account> {
  const account = await freshCredential(uid)
  const read = balanceReader(account)
  try {
    let remain = 0, total = 0, totalKnown = true
    if (account.enterpriseId) {
      const data = await read("/v2/billing/meter/get-enterprise-user-usage", {})
      const limit = Number(data?.limitNum ?? data?.limit_num)
      const used = Number(data?.credit ?? data?.used_num)
      if (!Number.isFinite(limit) || !Number.isFinite(used)) throw new Error("企业额度格式异常")
      total = limit < 0 ? -1 : Math.max(0, Math.round(limit))
      remain = limit < 0 ? -1 : Math.max(0, total - Math.round(used))
    } else if (account.site !== "cn") {
      const data = await read("/billing/meter/get-user-resource-summary", {})
      const rows = data?.Packages ?? data?.packages
      if (!Array.isArray(rows)) throw new Error("国际版额度格式异常")
      for (const item of creditPackages(rows)) {
        if (item.remaining == null) throw new Error("国际版额度格式异常")
        if (item.total == null || item.remaining > item.total) totalKnown = false
        total += item.total ?? 0
        remain += item.remaining
      }
    } else {
      const now = new Date()
      const body = {
        PageNumber: 1, PageSize: 100, ProductCode: "p_tcaca", Status: [0, 3],
        PackageEndTimeRangeBegin: now.toISOString().slice(0, 19).replace("T", " "),
        PackageEndTimeRangeEnd: new Date(now.getTime() + 100 * 365 * 86400000).toISOString().slice(0, 19).replace("T", " "),
      }
      const data = await read("/v2/billing/meter/get-user-resource", body)
      if (!Array.isArray(data?.Response?.Data?.Accounts)) throw new Error("国内版额度格式异常")
      for (const item of data.Response.Data.Accounts) {
        const cycleSize = capacity(item.CycleCapacitySizePrecise, item.CycleCapacitySize) ?? 0
        const cycle = cycleSize > 0
        const size = cycle ? cycleSize : capacity(item.CapacitySizePrecise, item.CapacitySize) ?? 0
        const reported = cycle ? capacity(item.CycleCapacityRemainPrecise, item.CycleCapacityRemain)
          : capacity(item.CapacityRemainPrecise, item.CapacityRemain)
        const used = cycle ? capacity(item.CycleCapacityUsedPrecise, item.CycleCapacityUsed)
          : capacity(item.CapacityUsedPrecise, item.CapacityUsed)
        const leftFromUsed = size > 0 && used != null ? size - used : Infinity
        const left = Math.max(0, Math.min(
          reported ?? (Number.isFinite(leftFromUsed) ? leftFromUsed : 0),
          leftFromUsed,
          size || Infinity,
        ))
        if (!size && left) totalKnown = false
        total += size
        remain += left
      }
    }
    updateAccount(uid, { credits: remain, total: totalKnown ? total : undefined, updatedAt: Date.now(), error: undefined })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!isAuthMessage(message)) updateAccount(uid, { error: message })
    throw error
  }
  return accounts().find(item => item.uid === uid)!
}

type BillingRead = (path: string, body: unknown) => Promise<any>

async function readCreditSchedule(read: BillingRead, now: number): Promise<CreditSchedule> {
  const paths = ["/billing/meter/get-user-resource", "/v2/billing/meter/get-user-resource"]
  let path = paths[0]
  const rows: unknown[] = []
  const seenPages = new Set<string>()
  const pageSize = 100
  const query = {
    PageSize: pageSize, ProductCode: "p_tcaca", Status: [0, 3],
    PackageEndTimeRangeBegin: beijingDateTime(now),
    PackageEndTimeRangeEnd: beijingDateTime(now + 101 * 365 * 86_400_000),
  }
  async function pageAt(page: number) {
    const data = await read(path, { ...query, PageNumber: page })
    const resources = data?.Response?.Data ?? data
    if (!Array.isArray(resources?.Accounts)) throw new UpstreamError("上游未返回积分批次", 200)
    return resources as { Accounts: unknown[]; TotalCount?: string | number }
  }
  for (let page = 1; page <= 20; page++) {
    let data
    try { data = await pageAt(page) }
    catch (error) {
      if (page > 1 && rows.length) return creditSchedule(rows, true, now, false)
      const unavailable = error instanceof UpstreamError && ([404, 405].includes(error.status)
        || error.status >= 200 && error.status < 300 && !Number.isFinite(error.code))
      if (!unavailable) throw error
      path = paths[1]
      data = await pageAt(page)
    }
    const signature = JSON.stringify(data.Accounts)
    if (seenPages.has(signature)) return creditSchedule(rows, true, now, false)
    seenPages.add(signature)
    rows.push(...data.Accounts)
    const count = data.TotalCount == null || data.TotalCount === "" ? NaN : Number(data.TotalCount)
    if (Number.isSafeInteger(count) && count >= 0) {
      if (rows.length >= count) return creditSchedule(rows, true, now)
      if (!data.Accounts.length) return creditSchedule(rows, true, now, false)
    } else if (data.Accounts.length < pageSize) return creditSchedule(rows, true, now)
  }
  return creditSchedule(rows, true, now, false)
}

const creditError = (error: unknown) => error instanceof UpstreamError && error.status === 403
  ? "HTTP 403" + (Number.isFinite(error.code) ? ` / ${error.code}` : "")
  : error instanceof Error ? error.message : String(error)
const creditRestricted = (error: unknown) => error instanceof UpstreamError && (error.status === 403 || error.code === 11140)

export async function readCreditDetails(uid: string): Promise<CreditSnapshot> {
  const now = Date.now()
  const snapshot: CreditSnapshot = { updatedAt: now }
  try {
    const account = await freshCredential(uid)
    const read = balanceReader(account)
    if (account.enterpriseId) {
      const data = await read("/v2/billing/meter/get-enterprise-user-usage", {})
      const limit = Number(data?.limitNum ?? data?.limit_num)
      const used = capacity(data?.credit, data?.used_num)
      if (!Number.isFinite(limit)) throw new Error("企业额度格式异常")
      if (limit < 0) snapshot.unlimited = true
      else if (used != null) snapshot.remaining = Math.max(0, limit - used)
      else throw new Error("企业额度格式异常")
      return snapshot
    }

    try {
      const data = await read("/billing/meter/get-user-resource-summary", {})
      const rows = data?.Packages ?? data?.packages
      if (!Array.isArray(rows)) throw new Error("上游未返回积分套餐")
      snapshot.packages = creditPackages(rows)
      if (snapshot.packages.every(item => item.remaining != null))
        snapshot.remaining = snapshot.packages.reduce((sum, item) => sum + (item.remaining ?? 0), 0)
      if (account.site !== "cn") snapshot.schedule = creditSchedule(rows, false, now)
    } catch (error) {
      snapshot.balanceError = creditError(error)
      if (creditRestricted(error)) { snapshot.restricted = true; return snapshot }
      if (error instanceof UpstreamError && error.status === 401) return snapshot
    }

    if (account.site === "cn") {
      try { snapshot.schedule = await readCreditSchedule(read, now) }
      catch (error) { snapshot.expiryError = creditError(error) }
    }
  } catch (error) {
    snapshot.balanceError = creditError(error)
    if (creditRestricted(error)) snapshot.restricted = true
  }
  return snapshot
}

export async function requestCheckin(account: Credential, action: "status" | "claim") {
  if (account.enterpriseId) throw new Error("企业账号不支持个人签到")
  const base = billingBase(account)
  const headers = billingHeaders(account)
  if (account.site !== "cn") {
    Object.assign(headers, {
      "User-Agent": `WorkBuddy/${INTL_VERSION} WorkBuddy AI/${INTL_VERSION} CLI/${CLI_VERSION}`,
      "X-IDE-Type": "WorkBuddy", "X-IDE-Name": "WorkBuddy AI", "X-IDE-Version": INTL_VERSION, "X-Product": "WorkBuddy AI",
    })
  }
  const post = (path: string) => envelope(base + path, { method: "POST", headers, body: {}, require200: true })
  if (action === "claim") return post("/v2/billing/meter/daily-checkin")
  const path = "/billing/meter/checkin-activity-status"
  if (account.site !== "cn") {
    try { return await post(path) }
    catch (error) {
      if (!(error instanceof UpstreamError && error.status === 404 && error.code !== 11140)) throw error
    }
  }
  return post("/v2" + path)
}

export type GiftStatus = { active: boolean; claimed: boolean; creditNum: number; endTime: string }
export type Voucher = { code: string; prizeName: string; validTo: string; grantedAt: string }

export async function giftStatus(uid: string): Promise<GiftStatus> {
  const data = await billingJSON(await freshCredential(uid), "/billing/meter/check-gift-claimed", "POST", {})
  if (!data || typeof data !== "object") throw new Error("上游礼包状态格式异常")
  return { active: data.active === true, claimed: data.claimed === true, creditNum: amount(data.credit_num), endTime: String(data.end_time || "") }
}

export async function claimGift(uid: string): Promise<number> {
  const status = await giftStatus(uid)
  if (!status.active || status.claimed || status.creditNum <= 0) throw new Error("当前没有可领取的礼包")
  const result = await billingJSON(await freshCredential(uid), "/billing/meter/claim-gift", "POST", {})
  const received = amount(result?.credit)
  if (!received) throw new Error("上游未返回领取积分，请刷新礼包状态确认结果")
  return received
}

export async function vouchers(uid: string): Promise<Voucher[]> {
  const account = await freshCredential(uid)
  if (account.site !== "cn" || account.enterpriseId) return []
  const data = await billingJSON(account, "/portal/activity/school/vouchers", "GET")
  if (!Array.isArray(data?.items)) throw new Error("上游券码列表格式异常")
  return data.items.filter((item: any) => typeof item?.code === "string" && item.code).map((item: any) => ({
    code: item.code, prizeName: String(item.prize_name || "券码"), validTo: String(item.valid_to || ""), grantedAt: String(item.granted_at || ""),
  }))
}

const text = (error: unknown) => error instanceof Error ? error.message : String(error)

// 与上游 nonChatModel 判据保持一致：嵌入/补全前缀、极小输出、媒体生成模型不可用于对话。
const ROUTER_MODEL_IDS = new Set(["auto", "fast-model", "balanced-model"])
function nonChatModel(id: string, maxOutputTokens: number, tags: string[]): boolean {
  const lower = id.toLowerCase()
  if (ROUTER_MODEL_IDS.has(lower)) return true
  if (["nes-", "completion-", "codewise-"].some(prefix => lower.startsWith(prefix))) return true
  if (maxOutputTokens > 0 && maxOutputTokens <= 256) return true
  return tags.some(tag => ["text-to-image", "image-to-image", "text-to-video", "image-to-video"].includes(tag.toLowerCase().trim()))
}

async function fetchCatalog(uid: string, path: string): Promise<any> {
  const account = await freshCredential(uid)
  return envelope(`${chatBase(account)}${path}`, {
    headers: { ...billingHeaders(account), "User-Agent": CHAT_UA[account.site], "X-Product": "SaaS", Accept: "application/json, text/plain, */*" },
  })
}

// 目录 = /v3/config（全量）与 /console 企业端点（cli agent 过滤）的并集；两路独立容错。
type CatalogModel = { id: string; name: string; offer: Offer }

export async function fetchModels(uid: string): Promise<CatalogModel[]> {
  const entries = new Map<string, CatalogModel>()
  let promos: ReturnType<typeof catalogPromotions> | undefined
  const collect = (raw: any) => {
    for (const item of Array.isArray(raw) ? raw : []) {
      if (typeof item?.id !== "string" || !item.id || item.disabled === true) continue
      if (nonChatModel(item.id, Number(item.maxOutputTokens) || 0, Array.isArray(item.tags) ? item.tags.map(String) : [])) continue
      if (!entries.has(item.id)) entries.set(item.id, {
        id: item.id, name: String(item.name || item.id),
        offer: catalogOffer(item.credits, item.tags, promos?.get(item.id)),
      })
    }
  }
  const errors: string[] = []
  try {
    const config = await fetchCatalog(uid, "/v3/config")
    promos = catalogPromotions(config?.modelPromotions)
    collect(config?.models)
  } catch (error) { errors.push(text(error)) }
  try {
    const data = await fetchCatalog(uid, "/console/enterprises/personal/models")
    const cli = data?.agents?.find((agent: any) => agent?.name === "cli")?.models
    if (Array.isArray(cli)) {
      const byId = new Map((Array.isArray(data.models) ? data.models : []).map((item: any) => [item?.id, item]))
      for (const id of cli) collect([byId.get(id)])
    } else collect(data?.models)
  } catch (error) { errors.push(text(error)) }
  if (!entries.size) throw new Error(errors[0] ? `获取模型列表失败：${errors[0]}` : "上游未返回可用模型")
  return [...entries.values()]
}

export async function refreshModelCatalog(): Promise<ModelEntry[]> {
  const merged = new Map<string, ModelEntry>()
  const errors: string[] = []
  for (const account of accounts()) {
    try {
      const realm = account.site === "cn" ? "cn" : "global"
      for (const entry of await fetchModels(account.uid)) {
        const key = `${realm}:${entry.id}`
        const existing = merged.get(key)
        merged.set(key, {
          id: entry.id, name: existing?.name ?? entry.name, realm,
          uids: [...(existing?.uids ?? []), account.uid],
          offers: { ...existing?.offers, [account.uid]: entry.offer },
        })
      }
    }
    catch (cause) { errors.push(`${account.nickname}：${text(cause)}`) }
  }
  if (!merged.size) throw new Error(errors[0] || "没有可用账号，请先登录")
  const list = [...merged.values()]
  saveModelCatalog(list)
  return list
}

function identityHeaders(account: Credential): Record<string, string> {
  const idSource = jwtClaim(account.accessToken, "id_source")
  const tokenSource = jwtClaim(account.accessToken, "token_source")
  const headers: Record<string, string> = {}
  if (idSource) headers["X-Id-Source"] = idSource
  if (!account.enterpriseId && !idSource) return headers
  if (account.enterpriseId && tokenSource) headers["X-Auth-Method"] = tokenSource
  const payload: Record<string, string> = { uin: account.uid }
  if (account.enterpriseId) payload.owner_uin = account.enterpriseId
  if (idSource) payload.id_source = idSource
  if (account.enterpriseId && tokenSource) payload.token_source = tokenSource
  headers["X-Userinfo"] = btoa(JSON.stringify(payload))
  return headers
}

export function chatHeaders(account: Credential, conversationId: string): Record<string, string> {
  const version = account.site === "cn" ? "5.9.3" : INTL_VERSION
  const brand = account.site === "cn" ? "WorkBuddy" : "workbuddy-ai"
  const messageId = timeOrderedId().replace(/-/g, "")
  const requestId = timeOrderedId().replace(/-/g, "")
  const trace = randomHex()
  const span = randomHex(8)
  const parent = randomHex(8)
  const domain = account.site === "cn" ? hostFrom(CHAT_CN) : "www.workbuddy.ai"
  return {
    "Content-Type": "application/json", Accept: "application/json", Authorization: `Bearer ${account.accessToken}`,
    "X-CodeBuddy-Request": "1", "X-Requested-With": "XMLHttpRequest", "X-User-Id": account.uid,
    "X-Private-Data": account.enterpriseId ? "true" : "false", "X-Product": "SaaS", "X-Agent-Purpose": "conversation",
    "X-IDE-Name": "WorkBuddy", "X-IDE-Type": "WorkBuddy", "X-IDE-Version": version,
    "User-Agent": `WorkBuddy/${version} ${brand}/${version} CLI/${CLI_VERSION}`,
    "X-Conversation-ID": conversationId, "X-Conversation-Request-ID": requestId,
    "X-Conversation-Message-ID": messageId, "X-Request-ID": messageId, "X-Root-Request-ID": requestId,
    "X-Trace-ID": trace, "X-B3-TraceId": trace, "X-B3-SpanId": span, "X-B3-ParentSpanId": parent,
    "X-B3-Sampled": "1", b3: `${trace}-${span}-1-${parent}`, traceparent: `00-${trace}-${span}-01`,
    "X-Agent-Type": "main", "X-Agent-Intent": "craft", "X-Stainless-Lang": "js",
    "X-Stainless-Package-Version": "6.25.0", "X-Stainless-OS": "Windows", "X-Stainless-Arch": "x64",
    "X-Stainless-Runtime": "node", "X-Stainless-Runtime-Version": "v22.21.1", "X-Stainless-Retry-Count": "0",
    "X-Agent-Runtime": "local-agent", "acp-connection-id": timeOrderedId(),
    baggage: `buddyId=,buddyName=,codebuddy.session_id=${conversationId},codebuddy.conversation_request_id=${requestId},x-agent-runtime=local-agent,x-agent-intent=craft`,
    "X-Domain": domain,
    ...identityHeaders(account),
    ...(account.enterpriseId ? { "X-Enterprise-Id": account.enterpriseId } : {}),
  }
}
