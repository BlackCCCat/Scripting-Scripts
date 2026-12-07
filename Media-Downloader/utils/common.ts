export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function sanitizeFileName(input: string): string {
  return (input || "douyin_video")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80) || "douyin_video"
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 B"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function formatEta(seconds?: number | null): string | null {
  if (seconds == null || seconds < 0 || !Number.isFinite(seconds)) return null
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const remainder = String(total % 60).padStart(2, "0")
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${remainder}` : `${minutes}:${remainder}`
}

export function formatDate(dateString: string): string {
  const date = new Date(dateString)
  if (Number.isNaN(date.getTime())) return dateString
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")} ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
}

export function extractFirstURL(text: string): string | null {
  // 只匹配标准的 URL 允许字符（字母、数字以及特定符号）
  // 这样无论它前后贴着什么中文、Emoji或中文标点，都能被精准地切割出来
  const urlRegex = /(https?:\/\/[a-zA-Z0-9\-_.~!*'();:@&=+$,/?#[\]%]+)/i
  const match = text.match(urlRegex)

  const url = match?.[0]
  return url && /^https?:\/\/[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d+)?(?:[/?#]|$)/i.test(url) ? url : null
}

export function isCookieLoginRequiredError(message: string): boolean {
  if (/is not a valid URL|请提供有效的 HTTP 或 HTTPS 下载链接/.test(message)) return false
  return /需要登录|fresh cookies|cookies?[^\r\n]*(?:needed|required|expired)|login|log in|logged in|sign in|authentication|unauthori[sz]ed|forbidden|HTTP Error 40[13]|private video|members-only|empty media response|匿名访问下不可用/i.test(message)
}

export function getString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null
}

export function getArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

export function safeJSONParse(text: string | null | undefined): unknown | null {
  if (!text) return null
  const candidates = [
    text,
    text.trim(),
    text.replace(/\u2028|\u2029/g, ""),
    text.replace(/\\u002F/g, "/"),
  ]

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate)
      if (typeof parsed === "string") {
        try {
          return JSON.parse(parsed)
        } catch {
          return parsed
        }
      }
      return parsed
    } catch {}
  }

  return null
}
