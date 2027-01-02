// 仅传递固定分类和非敏感的凭据版本号，后台 HTTP 作业不接触令牌。
export type AuthFailure = "expired" | "restricted" | "denied" | "unauthorized"
export const authMessages = {
  expired: "上游登录会话已失效，请重新授权",
  restricted: "上游账号受限（11140），已暂停聊天，请检查账号状态",
  denied: "上游拒绝访问（403），请检查账号和模型权限",
  missing: "缺少刷新令牌，请重新授权",
  rejected: "上游拒绝刷新登录态，已暂缓聊天，请重新授权",
  unknown: "暂时无法核实登录态，请稍后重试",
  renewed: "上游返回 401，登录态已刷新，请稍后重试",
  changed: "请求期间账号凭据已变更，请重新请求",
}
export const isAuthMessage = (message: string) => Object.values(authMessages).includes(message)

export type AuthState = {
  reason: Exclude<keyof typeof authMessages, "changed" | "denied">
  stamp: number
  strikes: number
  backoff: number
  until?: number
}

export function authProblem(account: { auth?: AuthState }, now = Date.now()): string {
  const state = account.auth
  return state && (!state.until || state.until > now) ? authMessages[state.reason] : ""
}

export type AuthSignal = { kind: AuthFailure; upstreamCode?: string }

export function classifyAuth(status: number, detail: string | Record<string, unknown>): AuthSignal | undefined {
  let body
  if (typeof detail === "string") {
    try { body = JSON.parse(detail) } catch { /* 网关可能只返回 HTML */ }
  } else body = detail
  const code = Number(body?.error?.code ?? body?.code)
  const message = body?.error?.message ?? body?.msg ?? body?.message ?? body?.error ?? detail
  if (code === 11140) return { kind: "restricted", upstreamCode: "11140" }
  if (code === 12153) return { kind: "expired", upstreamCode: "12153" }
  if (/offline user session not found/i.test(String(message))) return { kind: "expired" }
  if (status === 403 || code === 403 || body?.error?.status === 403) return { kind: "denied" }
  if (status === 401 || code === 401 || body?.error?.status === 401 || body?.error?.code === "invalid_token")
    return { kind: "unauthorized" }
}
