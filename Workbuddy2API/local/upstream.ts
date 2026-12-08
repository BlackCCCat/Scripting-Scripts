import { accounts, credential, localClaimTimes, rememberCheckinStatus, saveCredential, saveModelCatalog, todayInChina, updateAccount, type Account, type Credential, type ModelEntry, type Site } from "./store"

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
const MP_UA = "Mozilla/5.0 (Linux; Android 14; MicroMessenger/8.0.49 WeChat/0.8.0 MiniProgramEnv/android; wkbrowser xweb)"
const CLI_VERSION = "2.165.0"
const CHAT_UA: Record<Site, string> = {
  cn: `WorkBuddy/5.9.3 WorkBuddy/5.9.3 CLI/${CLI_VERSION}`,
  intl: `WorkBuddy/5.8.4 workbuddy-ai/5.8.4 CLI/${CLI_VERSION}`,
  workbuddy: `WorkBuddy/5.8.4 workbuddy-ai/5.8.4 CLI/${CLI_VERSION}`,
}

export type LoginSession = { site: Site; state: string; url: string; startedAt: number }
export type GrowthTask = {
  task_code: string; title: string; task_desc: string; description: string
  task_type?: string; jump_url?: string
  current?: number; target?: number; accept_status: string; claimed: boolean
  claimable: boolean; has_reward: boolean; locked: boolean; miniprogram: boolean
  completedAt?: number; claimedAt?: number; rewardCredit?: number; rewardEnergy?: number
}

export type CampaignTask = {
  code: string; title: string; current: number; target: number; credit: number
  completedAt?: string; claimedAt?: string; jumpUrl?: string; kind?: string
}
export type CampaignActivity = {
  code: string; title: string; pagePath: string; tasks: CampaignTask[]; error?: string
}
export type StreakStatus = {
  days?: number; makeupCards?: number; lotteryChances?: number
  tiers?: Array<{ name: string; status: string; credit?: number; energy?: number; cards?: number; chances?: number }>
  nextTier?: string; nextTierRemaining?: number
  heatmap: Array<{ date: string; score: number | null }>
  today?: string; todayActive?: boolean; error?: string
}

export class UpstreamError extends Error {
  constructor(message: string, readonly status: number, readonly code?: number) { super(message) }
}

function loginPending(error: unknown): boolean {
  return error instanceof UpstreamError
    ? error.code === 11217 || error.code === 12151 || error.status >= 500
    : error instanceof TypeError
}

async function envelope(url: string, options: { method?: string; headers?: Record<string, string>; body?: unknown; timeout?: number } = {}): Promise<any> {
  const response = await fetch(url, {
    method: options.method ?? "GET", timeout: options.timeout ?? 30,
    headers: { Accept: "application/json", "Content-Type": "application/json", ...options.headers },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  })
  const raw = await response.text()
  let payload: any
  try { payload = JSON.parse(raw) } catch { throw new UpstreamError(`上游返回了无法解析的内容（HTTP ${response.status}）`, response.status) }
  if (!response.ok || payload?.code !== 0) {
    throw new UpstreamError(String(payload?.msg ?? payload?.message ?? `上游 HTTP ${response.status}`).slice(0, 180), response.status, Number(payload?.code))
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
    expiresAt: Date.now() + Number(token.expiresIn || 0) * 1000,
  }
  saveCredential(value)
  return value
}

const refreshing = new Map<string, Promise<Credential>>()
const checkingIn = new Map<string, Promise<boolean>>()

function randomHex(bytes = 16): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)), byte => byte.toString(16).padStart(2, "0")).join("")
}

export function timeOrderedId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  let time = Date.now()
  for (let index = 5; index >= 0; index--) {
    bytes[index] = time % 256
    time = Math.floor(time / 256)
  }
  bytes[6] = bytes[6] & 0x0f | 0x70
  bytes[8] = bytes[8] & 0x3f | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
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

export async function freshCredential(uid: string): Promise<Credential> {
  const saved = credential(uid)
  if (!saved) throw new Error("账号凭据不存在，请重新登录")
  if (saved.expiresAt > Date.now() + 5 * 60_000) return saved
  if (!saved.refreshToken) throw new Error("导入的 Access Token 已过期或即将过期，请重新授权或导入含刷新令牌的凭据")
  const inFlight = refreshing.get(uid)
  if (inFlight) return inFlight
  const promise = (async () => {
    const base = chatBase(saved)
    const data = await envelope(`${base}/v2/plugin/auth/token/refresh`, {
      method: "POST", body: {}, headers: {
        Accept: "application/json, text/plain, */*", Authorization: `Bearer ${saved.accessToken}`,
        "X-Requested-With": "XMLHttpRequest", "X-Request-ID": randomHex(),
        "X-Refresh-Token": saved.refreshToken, "X-User-Id": uid, "X-Domain": hostFrom(base),
        "X-Product": "SaaS", "User-Agent": CHAT_UA[saved.site],
        "X-Auth-Refresh-Source": "plugin", ...(saved.enterpriseId ? { "X-Enterprise-Id": saved.enterpriseId } : {}),
      },
    })
    if (!data?.accessToken) throw new Error("刷新登录态失败，请重新授权")
    const next = { ...saved, accessToken: data.accessToken, refreshToken: data.refreshToken || saved.refreshToken,
      domain: data.domain || saved.domain, expiresAt: Number(data.expiresIn) > 0 ? Date.now() + Number(data.expiresIn) * 1000 : saved.expiresAt }
    saveCredential(next)
    return next
  })()
  refreshing.set(uid, promise)
  try { return await promise } finally { refreshing.delete(uid) }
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

function chatBase(account: Credential): string {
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

async function accountJSON(uid: string, path: string, method = "GET", body?: unknown, headers?: Record<string, string>, kind: "chat" | "billing" = "chat"): Promise<any> {
  const account = await freshCredential(uid)
  return envelope(`${kind === "billing" ? billingBase(account) : chatBase(account)}${path}`, { method, body, headers: { ...billingHeaders(account), ...headers } })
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

export async function refreshBalance(uid: string): Promise<Account> {
  const account = await freshCredential(uid)
  try {
    let remain = 0, total = 0, totalKnown = true
    if (account.enterpriseId) {
      const data = await accountJSON(uid, "/v2/billing/meter/get-enterprise-user-usage", "POST", {}, undefined, "billing")
      const limit = Number(data?.limitNum ?? data?.limit_num)
      const used = Number(data?.credit ?? data?.used_num)
      if (!Number.isFinite(limit) || !Number.isFinite(used)) throw new Error("企业额度格式异常")
      total = limit < 0 ? -1 : Math.max(0, Math.round(limit))
      remain = limit < 0 ? -1 : Math.max(0, total - Math.round(used))
    } else if (account.site !== "cn") {
      const data = await accountJSON(uid, "/billing/meter/get-user-resource-summary", "POST", {}, undefined, "billing")
      if (!Array.isArray(data?.Packages)) throw new Error("国际版额度格式异常")
      for (const item of data.Packages) {
        const size = capacity(item.CycleTotalCapacity) ?? 0
        const left = capacity(item.CycleRemainCapacity) ?? 0
        if (!size && left) totalKnown = false
        total += size
        remain += size ? Math.min(size, left) : left
      }
    } else {
      const now = new Date()
      const body = {
        PageNumber: 1, PageSize: 100, ProductCode: "p_tcaca", Status: [0, 3],
        PackageEndTimeRangeBegin: now.toISOString().slice(0, 19).replace("T", " "),
        PackageEndTimeRangeEnd: new Date(now.getTime() + 100 * 365 * 86400000).toISOString().slice(0, 19).replace("T", " "),
      }
      const data = await accountJSON(uid, "/v2/billing/meter/get-user-resource", "POST", body, undefined, "billing")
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
  } catch (error) { updateAccount(uid, { error: error instanceof Error ? error.message : String(error) }); throw error }
  return accounts().find(item => item.uid === uid)!
}

export async function checkin(uid: string): Promise<void> {
  const account = await freshCredential(uid)
  if (account.site !== "cn" || account.enterpriseId) throw new Error("该账号不支持国内版个人签到")
  try { await accountJSON(uid, "/v2/billing/meter/daily-checkin", "POST", {}, undefined, "billing") }
  catch (error) {
    if (!(error instanceof UpstreamError && /已签到|already/i.test(error.message))) throw error
  }
  updateAccount(uid, { checkedIn: todayInChina() })
  try { await refreshCheckinStatus(uid, true) } catch { }
  // A balance read can fail after a confirmed check-in; keep the check-in result.
  try { await refreshBalance(uid) } catch { }
}

export async function refreshCheckinStatus(uid: string, force = false): Promise<boolean> {
  const pending = checkingIn.get(uid)
  if (pending && !force) return pending
  const request = (async () => {
    const account = await freshCredential(uid)
    if (account.site !== "cn" || account.enterpriseId) throw new Error("该账号不支持国内版个人签到")
    const data = await accountJSON(uid, "/v2/billing/meter/checkin-activity-status", "POST", {}, undefined, "billing")
    if (typeof data?.today_checked_in !== "boolean") throw new Error("上游未返回今日签到状态")
    // The status read can lag behind a confirmed check-in POST.
    const done = data.today_checked_in || accounts().some(item => item.uid === uid && item.checkedIn === todayInChina())
    updateAccount(uid, { checkedIn: done ? todayInChina() : undefined,
      checkinActive: typeof data.active === "boolean" ? data.active : undefined })
    rememberCheckinStatus(uid)
    return done
  })()
  checkingIn.set(uid, request)
  try { return await request }
  finally { if (checkingIn.get(uid) === request) checkingIn.delete(uid) }
}

export type GiftStatus = { active: boolean; claimed: boolean; creditNum: number; endTime: string }
export type Voucher = { code: string; prizeName: string; validTo: string; grantedAt: string }

export async function giftStatus(uid: string): Promise<GiftStatus> {
  const data = await accountJSON(uid, "/billing/meter/check-gift-claimed", "POST", {}, undefined, "billing")
  if (!data || typeof data !== "object") throw new Error("上游礼包状态格式异常")
  return { active: data.active === true, claimed: data.claimed === true, creditNum: amount(data.credit_num), endTime: String(data.end_time || "") }
}

export async function claimGift(uid: string): Promise<number> {
  const status = await giftStatus(uid)
  if (!status.active || status.claimed || status.creditNum <= 0) throw new Error("当前没有可领取的礼包")
  const result = await accountJSON(uid, "/billing/meter/claim-gift", "POST", {}, undefined, "billing")
  const received = amount(result?.credit)
  if (!received) throw new Error("上游未返回领取积分，请刷新礼包状态确认结果")
  return received
}

export async function vouchers(uid: string): Promise<Voucher[]> {
  const account = await freshCredential(uid)
  if (account.site !== "cn" || account.enterpriseId) return []
  const data = await accountJSON(uid, "/portal/activity/school/vouchers", "GET", undefined, undefined, "billing")
  if (!Array.isArray(data?.items)) throw new Error("上游券码列表格式异常")
  return data.items.filter((item: any) => typeof item?.code === "string" && item.code).map((item: any) => ({
    code: item.code, prizeName: String(item.prize_name || "券码"), validTo: String(item.valid_to || ""), grantedAt: String(item.granted_at || ""),
  }))
}

function taskProgress(value: unknown): number | undefined {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return undefined
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : undefined
}

function parseTasks(data: any, miniprogram: boolean): GrowthTask[] {
  if (!Array.isArray(data?.tasks)) throw new Error("上游任务列表格式异常")
  return data.tasks.flatMap((raw: any) => {
    const code = raw?.task_code || raw?.code
    if (typeof code !== "string" || !code) return []
    const progress = raw.progress && typeof raw.progress === "object" ? raw.progress : raw
    const current = taskProgress(progress.current)
    const target = taskProgress(progress.target)
    const claimed = raw.claimed === true || raw.claimed === "true" || raw.accept_status === "claimed"
    const status = String(raw.accept_status || raw.status || "未接受")
    const completedAt = typeof raw.completed_at === "string" ? Date.parse(raw.completed_at) : NaN
    return [{ task_code: code, title: String(raw.title || raw.task_title || raw.task_name || code), task_desc: String(raw.task_desc || ""),
      description: String(raw.description || ""), task_type: String(raw.task_type || ""), jump_url: String(raw.jump_url || ""), current, target, accept_status: status,
      claimed, claimable: !claimed && ((target != null && target > 0 && current != null && current >= target) || ((target == null || target === 0) && status === "completed")),
      has_reward: raw.has_reward === true, locked: raw.locked === true || raw.locked === "true", miniprogram,
      completedAt: Number.isFinite(completedAt) ? completedAt : undefined,
      rewardCredit: taskProgress(raw.reward_credit), rewardEnergy: taskProgress(raw.reward_energy) }]
  })
}

function mergeTaskSources(main: GrowthTask[], extra: GrowthTask[]): GrowthTask[] {
  const merged = new Map(main.map(task => [task.task_code, task]))
  for (const task of extra) {
    const previous = merged.get(task.task_code)
    if (!previous || !previous.claimed && (task.claimed || (task.claimable && (!previous.claimable || !previous.miniprogram)) || (previous.locked && !task.locked))) {
      merged.set(task.task_code, task)
    }
  }
  return [...merged.values()]
}

function growthHeaders(miniprogram = false): Record<string, string> {
  return {
    Origin: CHAT_CN, Referer: `${CHAT_CN}/profile/growth-center`,
    "User-Agent": miniprogram ? MP_UA : CHAT_UA.cn,
    ...(miniprogram ? { "X-Client-Platform": "miniprogram" } : {}),
  }
}

export async function listTasks(uid: string, onWarning?: (message: string) => void): Promise<GrowthTask[]> {
  const account = await freshCredential(uid)
  if (account.enterpriseId) throw new Error("企业账号没有个人成长任务")
  const sources = account.site === "cn" ? [
    { name: "桌面", path: "/v2/activity/growth/tasks", headers: growthHeaders(), miniprogram: false },
    { name: "小程序", path: "/v2/activity/growth/tasks", headers: growthHeaders(true), miniprogram: true },
    { name: "等级", path: "/activity/growth/tasks", headers: undefined, miniprogram: false },
  ] : [{ name: "国际", path: "/v2/activity/growth/tasks", headers: undefined, miniprogram: false }]
  let merged: GrowthTask[] = [], succeeded = 0
  const failures: string[] = []
  for (const source of sources) {
    try {
      const data = await accountJSON(uid, source.path, "GET", undefined, source.headers)
      merged = mergeTaskSources(merged, parseTasks(data, source.miniprogram))
      succeeded++
    } catch (error) { failures.push(`${source.name}任务读取失败：${error instanceof Error ? error.message : String(error)}`) }
  }
  if (!succeeded) throw new Error(failures.join("；"))
  if (failures.length) onWarning?.(failures.join("；"))
  return withClaimTimes(uid, merged)
}

const CAMPAIGNS = [
  { code: "campaign_starbucks_2026", title: "星巴克协作", pagePath: "subpackages/secondary/starbucks-activity-428/index",
    names: { ai_chat: "与 AI 对话 3 次", expert: "召唤专家并对话", app: "解锁 App 能力" },
    kinds: { ai_chat: "chat", expert: "expert", app: "app" }, times: { ai_chat: 3 } },
  { code: "campaign_reporter_2026", title: "记者节福利活动", pagePath: "subpackages/journalist-benefit/index",
    names: { expert_chat: "体验媒体工作助理专家", skill_use: "体验采访素材整理技能", desktop_same: "体验内容发布排期灵感" },
    kinds: { expert_chat: "expert", skill_use: "skill", desktop_same: "desktop" }, times: {} },
] as const

let extraReadTail: Promise<void> = Promise.resolve()
let lastExtraReadAt = 0
function pacedExtraRead<T>(run: () => Promise<T>): Promise<T> {
  const result = extraReadTail.then(async () => {
    const delay = Math.max(0, 1050 - (Date.now() - lastExtraReadAt))
    if (delay) await new Promise<void>(resolve => setTimeout(resolve, delay))
    lastExtraReadAt = Date.now()
    return run()
  })
  extraReadTail = result.then(() => undefined, () => undefined)
  return result
}

export async function fetchCampaignActivities(uid: string): Promise<CampaignActivity[]> {
  const account = await freshCredential(uid)
  if (account.site !== "cn" || account.enterpriseId) return []
  const result: CampaignActivity[] = []
  for (const spec of CAMPAIGNS) {
    try {
      // 运营活动是计费域的独立清单，不能从成长任务列表推断。
      const data = await pacedExtraRead(() => envelope(`https://www.codebuddy.cn/portal/activity/tasks?activity_code=${encodeURIComponent(spec.code)}`, {
        headers: { ...billingHeaders(account), Origin: "https://www.codebuddy.cn", Referer: "https://www.codebuddy.cn/",
          "X-Requested-With": "XMLHttpRequest", "X-Product": "SaaS", "X-CodeBuddy-Request": "1" },
      }))
      if (!Array.isArray(data?.tasks)) throw new Error("上游未返回活动任务列表")
      const progress = new Map<string, any>((Array.isArray(data.progress) ? data.progress : [])
        .filter((item: any) => typeof item?.task_code === "string").map((item: any) => [item.task_code, item]))
      const tasks: CampaignTask[] = data.tasks.flatMap((raw: any) => {
        const code = raw?.task_code
        if (typeof code !== "string" || !code) return []
        const done = progress.get(code) ?? {}
        const names = spec.names as Record<string, string>
        const kinds = spec.kinds as Record<string, string>
        const times = spec.times as Record<string, number>
        return [{ code, title: String(raw.title || raw.task_title || names[code] || code),
          current: taskProgress(done.progress) ?? 0, target: taskProgress(raw.target_count) || times[code] || 1,
          credit: taskProgress(raw.reward_credit) ?? 0, completedAt: String(done.completed_at || "") || undefined,
          claimedAt: String(done.claimed_at || "") || undefined, jumpUrl: typeof raw.jump_url === "string" ? raw.jump_url : undefined,
          kind: String(raw.kind || kinds[code] || "") || undefined }]
      })
      result.push({ code: spec.code, title: spec.title, pagePath: spec.pagePath, tasks })
    } catch (error) {
      result.push({ code: spec.code, title: spec.title, pagePath: spec.pagePath, tasks: [],
        error: error instanceof Error ? error.message : String(error) })
    }
  }
  return result
}

export async function fetchStreakStatus(uid: string): Promise<StreakStatus> {
  const account = await freshCredential(uid)
  if (account.site !== "cn" || account.enterpriseId) return { heatmap: [] }
  const state: StreakStatus = { heatmap: [] }
  const errors: string[] = []
  try {
    const data = await pacedExtraRead(() => accountJSON(uid, "/activity/growth/streak"))
    state.days = taskProgress(data?.streak?.days)
    state.makeupCards = taskProgress(data?.makeup_cards?.balance ?? data?.makeup_cards)
    const redemption = data?.redemption_status ?? {}
    const tierRows = Array.isArray(redemption?.tiers) ? redemption.tiers : []
    state.tiers = (["7d", "14d", "28d"] as const).map(name => {
      const row = tierRows.find((item: any) => item?.tier === name || item?.name === name) ?? {}
      return { name, status: String(redemption[`tier_${name}_status`] ?? redemption[name] ?? row.status ?? "未提供"),
        credit: taskProgress(row.credit), energy: taskProgress(row.energy),
        cards: taskProgress(row.cards), chances: taskProgress(row.chances) }
    })
    state.nextTier = typeof data?.streak?.next_tier === "string" ? data.streak.next_tier : undefined
    state.nextTierRemaining = taskProgress(data?.streak?.next_tier_remaining)
  } catch (error) { errors.push(`连登状态：${error instanceof Error ? error.message : String(error)}`) }
  try {
    const data = await pacedExtraRead(() => accountJSON(uid, "/activity/growth/heatmap"))
    const cells = Array.isArray(data) ? data : [data?.cells, data?.days, data?.heatmap].find(Array.isArray) ?? []
    state.heatmap = cells.flatMap((raw: any) => {
      const date = String(raw?.date ?? raw?.day ?? "")
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return []
      const value = raw?.score
      const score = (typeof value === "number" || typeof value === "string" && value.trim()) && value != null && Number.isFinite(Number(value))
        ? Number(value) : null
      return [{ date, score }]
    }).sort((a: { date: string }, b: { date: string }) => a.date.localeCompare(b.date))
    state.today = typeof data?.today?.date === "string" ? data.today.date : undefined
    state.todayActive = typeof data?.today?.is_active === "boolean" ? data.today.is_active : undefined
  } catch (error) { errors.push(`连登日历：${error instanceof Error ? error.message : String(error)}`) }
  try {
    const data = await pacedExtraRead(() => accountJSON(uid, "/activity/growth/lottery/summary"))
    const chances = taskProgress(data?.chances)
    if (chances == null) throw new Error("上游未返回抽奖次数")
    state.lotteryChances = chances
  } catch {
    try {
      const data = await pacedExtraRead(() => accountJSON(uid, "/activity/growth/lottery/chances"))
      const chances = taskProgress(data?.balance)
      if (chances == null) throw new Error("上游未返回抽奖次数")
      state.lotteryChances = chances
    } catch (error) { errors.push(`抽奖次数：${error instanceof Error ? error.message : String(error)}`) }
  }
  if (errors.length) state.error = errors.join("；")
  return state
}

function withClaimTimes(uid: string, tasks: GrowthTask[]): GrowthTask[] {
  const times = localClaimTimes()
  return tasks.map(task => task.claimed ? { ...task, claimedAt: times[`${uid}:${task.task_code}`] } : task)
}

function alreadyClaimed(error: unknown): boolean {
  return error instanceof UpstreamError && /\balready[\s_-]*claimed\b|已领取|已领过/i.test(error.message)
}

export async function acceptTask(uid: string, task: GrowthTask): Promise<void> {
  const account = await freshCredential(uid)
  if (account.site !== "cn" || account.enterpriseId) throw new Error("该账号任务只支持查看")
  const data = await accountJSON(uid, "/v2/activity/growth/tasks/accept", "POST", { task_codes: [task.task_code] }, growthHeaders(task.miniprogram))
  const result = Array.isArray(data?.results) ? data.results.find((item: any) => item?.task_code === task.task_code) : undefined
  if (typeof result?.status === "string" && !["accepted", "already_accepted"].includes(result.status)) {
    throw new UpstreamError(String(result.message || result.status).slice(0, 180), 200)
  }
}

// The caller verifies the claimed state before writing a local claim timestamp.
export async function claimTask(uid: string, task: GrowthTask): Promise<boolean> {
  const account = await freshCredential(uid)
  if (account.site !== "cn" || account.enterpriseId) throw new Error("该账号任务只支持查看")
  if (task.miniprogram) {
    try {
      const result = await accountJSON(uid, `/activity/growth/tasks/${encodeURIComponent(task.task_code)}/claim`, "POST", {}, growthHeaders(true))
      return result?.already_claimed !== true
    } catch (error) {
      if (alreadyClaimed(error)) return false
      if (!(error instanceof UpstreamError && error.status === 400)) throw error
    }
  }
  const token = await freshCredential(uid)
  try {
    const result = await envelope(`https://www.workbuddy.cn/activity/growth/tasks/${encodeURIComponent(task.task_code)}/claim`, {
      method: "POST", body: {}, headers: {
        Authorization: `Bearer ${token.accessToken}`, Accept: "application/json, text/plain, */*",
        "Content-Type": "application/json", Origin: "https://www.workbuddy.cn",
        Referer: "https://www.workbuddy.cn/profile/growth-center", "X-Client-Platform": "web",
        "User-Agent": CHAT_UA[token.site], "X-User-Id": token.uid,
        "X-Domain": token.domain || hostFrom(billingBase(token)),
        ...(token.enterpriseId ? { "X-Enterprise-Id": token.enterpriseId, "X-Tenant-Id": token.enterpriseId } : {}),
      },
    })
    return result?.already_claimed !== true
  } catch (error) { if (alreadyClaimed(error)) return false; throw error }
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
export async function fetchModels(uid: string): Promise<Array<Pick<ModelEntry, "id" | "name">>> {
  const entries = new Map<string, Pick<ModelEntry, "id" | "name">>()
  const collect = (raw: any) => {
    for (const item of Array.isArray(raw) ? raw : []) {
      if (typeof item?.id !== "string" || !item.id || item.disabled === true) continue
      if (nonChatModel(item.id, Number(item.maxOutputTokens) || 0, Array.isArray(item.tags) ? item.tags.map(String) : [])) continue
      if (!entries.has(item.id)) entries.set(item.id, { id: item.id, name: String(item.name || item.id) })
    }
  }
  const errors: string[] = []
  try { collect((await fetchCatalog(uid, "/v3/config"))?.models) }
  catch (error) { errors.push(text(error)) }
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
        merged.set(key, { ...entry, realm, uids: [...(merged.get(key)?.uids ?? []), account.uid] })
      }
    }
    catch (cause) { errors.push(`${account.nickname}：${text(cause)}`) }
  }
  if (!merged.size) throw new Error(errors[0] || "没有可用账号，请先登录")
  const list = [...merged.values()]
  saveModelCatalog(list)
  return list
}

export async function reportGrowthEvents(uid: string, events: Record<string, unknown>[]): Promise<void> {
  const account = await freshCredential(uid)
  if (account.site !== "cn" || account.enterpriseId) throw new Error("该账号不能上报国内成长任务")
  const response = await fetch(`${chatBase(account)}/v2/report`, {
    method: "POST", timeout: 30, body: JSON.stringify(events),
    headers: {
      Accept: "application/json, text/plain, */*", "Content-Type": "application/json;charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest", "X-Request-ID": randomHex(), "X-Product": "SaaS",
      "User-Agent": CHAT_UA.cn, Authorization: `Bearer ${account.accessToken}`,
      "X-User-Id": uid, "X-Domain": hostFrom(chatBase(account)),
    },
  })
  const raw = await response.text()
  if (!response.ok) throw new UpstreamError(`任务事件上报失败（HTTP ${response.status}）`, response.status)
  // 桌面事件接口也可能以空响应体确认传输成功；最终是否计入任务仍以回读进度为准。
  if (!raw.trim()) return
  let payload: any
  try { payload = JSON.parse(raw) } catch { throw new UpstreamError("任务事件上报返回无法解析的内容", response.status) }
  if (payload?.code !== 0 && payload?.code !== "0") throw new UpstreamError(String(payload?.msg ?? payload?.message ?? "任务事件上报被拒绝").slice(0, 180), response.status, Number(payload?.code))
}

async function buddyJSON(uid: string, action: string, body?: unknown): Promise<any> {
  const path = `/activity/growth/buddy/${action}`
  const method = body === undefined ? "GET" : "POST"
  try { return await accountJSON(uid, `/v2${path}`, method, body, growthHeaders()) }
  catch (error) {
    if (!(error instanceof UpstreamError && [404, 405].includes(error.status))) throw error
    return accountJSON(uid, path, method, body, growthHeaders())
  }
}

export async function readBuddyPresence(uid: string): Promise<boolean> {
  try {
    const data = await accountJSON(uid, "/v2/activity/growth/buddy/visible", "GET", undefined, growthHeaders())
    if (typeof data?.has_buddy === "boolean") return data.has_buddy
  } catch (error) {
    if (!(error instanceof UpstreamError && [404, 405].includes(error.status))) throw error
  }
  const data = await buddyJSON(uid, "info")
  if (data && Object.hasOwn(data, "buddy")) return !!data.buddy && typeof data.buddy === "object" && Object.keys(data.buddy).length > 0
  throw new Error("上游未返回 Buddy 实例状态")
}

export async function adoptFirstBuddy(uid: string): Promise<void> {
  await buddyJSON(uid, "agreement", { agree: true })
  await buddyJSON(uid, "first", {})
}

export async function requestTaskConversation(uid: string, model: string, prompt: string): Promise<{ conversationId: string; frames: string; sentAt: number }> {
  const account = await freshCredential(uid)
  const base = chatBase(account)
  const headers = { ...billingHeaders(account), ...growthHeaders(), "Content-Type": "application/json" }
  const path = "/console/webchat/conversations"
  const post = (path: string, body: unknown, timeout = 20, accept = "application/json") => fetch(base + path, {
    method: "POST", timeout, headers: { ...headers, Accept: accept }, body: JSON.stringify(body),
  })
  const created = await post(path, { name: `WorkBuddy2API-${timeOrderedId()}` })
  const meta = await created.json().catch(() => null) as { code?: number | string; data?: { conversationId?: unknown }; msg?: string } | null
  if (!created.ok || meta?.code != null && meta.code !== 0 && meta.code !== "0") {
    throw new UpstreamError(meta?.msg || `创建任务会话失败（HTTP ${created.status}）`, created.status, Number(meta?.code))
  }
  const conversationId = meta?.data?.conversationId
  if (typeof conversationId !== "string" || !conversationId.trim()) throw new Error("上游未返回任务会话 ID")
  try {
    const sentAt = Date.now()
    const response = await post("/console/chat/completions", {
      conversationId, model, stream: true, messages: [{ role: "user", content: prompt }],
    }, 90, "text/event-stream")
    if (!response.ok) throw new UpstreamError(`任务对话失败（HTTP ${response.status}）`, response.status)
    return { conversationId, frames: await response.text(), sentAt }
  } finally {
    try {
      const stopped = await post(`${path}/${encodeURIComponent(conversationId)}/stop`, {})
      const result = await stopped.json().catch(() => null) as { code?: number | string } | null
      if (!stopped.ok || result?.code != null && result.code !== 0 && result.code !== "0")
        console.warn("任务会话结束请求未获确认", stopped.status, result?.code)
    } catch (error) { console.warn("任务会话结束请求未获确认", error instanceof UpstreamError ? error.status : undefined) }
  }
}

export function accountBase(uid: string): string {
  const saved = credential(uid)
  if (!saved) throw new Error("账号不存在")
  return chatBase(saved)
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

export function chatHeaders(account: Credential, conversationId: string, agentType: "main" | "auxiliary" = "main"): Record<string, string> {
  const version = account.site === "cn" ? "5.9.3" : "5.8.4"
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
    "X-Agent-Type": agentType, "X-Agent-Intent": "craft", "X-Stainless-Lang": "js",
    "X-Stainless-Package-Version": "6.25.0", "X-Stainless-OS": "Windows", "X-Stainless-Arch": "x64",
    "X-Stainless-Runtime": "node", "X-Stainless-Runtime-Version": "v22.21.1", "X-Stainless-Retry-Count": "0",
    "X-Agent-Runtime": "local-agent", "acp-connection-id": timeOrderedId(),
    baggage: `buddyId=,buddyName=,codebuddy.session_id=${conversationId},codebuddy.conversation_request_id=${requestId},x-agent-runtime=local-agent,x-agent-intent=craft`,
    "X-Domain": domain,
    ...identityHeaders(account),
    ...(account.enterpriseId ? { "X-Enterprise-Id": account.enterpriseId } : {}),
  }
}
