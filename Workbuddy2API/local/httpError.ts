import { isAuthMessage } from "./auth"
import type { DiagnosticFields } from "./diagnostics"

export function safeError(error: unknown): DiagnosticFields {
  const value = error && typeof error === "object" ? error as Record<string, unknown> : {}
  const rawName = error instanceof Error ? error.name : "UnknownError"
  const name = /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(rawName) ? rawName : "Error"
  const rawCode = typeof value.code === "number" && Number.isInteger(value.code) ? String(value.code) : value.code
  const code = typeof rawCode === "string" && /^(?:[A-Z][A-Z0-9_]{1,39}|-?\d{1,6})$/.test(rawCode) ? rawCode : ""
  const status = typeof value.status === "number" && Number.isInteger(value.status) ? value.status : 0
  const detail = typeof value.detail === "string" ? value.detail : ""
  const upstreamCode = detail.match(/"code"\s*:\s*"?(\d{1,6})"?/)?.[1] ?? ""
  const message = error instanceof Error ? error.message : ""
  const safeMessage = isAuthMessage(message) ? message
    : /网络连接已中断|网络连接已丢失|network connection was lost|connection reset|socket hang up/i.test(message) ? "网络连接中断"
    : /timeout|timed out|超时/i.test(message) ? "请求超时"
    : /客户端连接已关闭|aborted|cancelled|canceled/i.test(message) ? "客户端主动断开或取消"
    : message.includes("没有可用账号") ? "没有符合模型、区域、启用及额度条件的账号"
    : message.includes("固定账号已停用") ? "所选固定账号已停用"
    : message.includes("固定账号额度已用尽") ? "所选固定账号额度已用尽"
    : message.includes("固定账号的该模型正在限流") ? "所选固定账号的模型正在限流"
    : message.includes("上游模型限流") ? "上游模型限流"
    : message.includes("需要 model 和非空 messages 数组") ? "请求缺少模型或消息"
    : /上游响应不完整|上游事件流格式错误|上游响应超过 12 MB|上游响应解码失败/.exec(message)?.[0]
  const upstreamReason = /6004|14003|6000/.test(upstreamCode) ? "模型限流或繁忙"
    : upstreamCode === "14018" ? "账号额度不足" : undefined
  return { name, ...(code ? { code } : {}), ...(status ? { status } : {}),
    ...(upstreamCode ? { upstreamCode } : {}), message: safeMessage ?? upstreamReason ?? (status >= 400 ? `上游返回 HTTP ${status}，原文已省略` : "原始错误已省略，查看相邻阶段与计数") }
}
