export const XIAOHONGSHU_DOMAINS = ["xiaohongshu.com", "xhslink.com", "xhslink.cn"]

export function resolveXiaohongshuLoginRedirect(output: string): string | null {
  const match = output.match(/Unsupported URL:\s*(https?:\/\/[^\s"'<>]+)/i)
  if (!match) return null
  try {
    const login = new URL(match[1])
    if (!["xiaohongshu.com", "www.xiaohongshu.com"].includes(login.hostname) || !/^\/login\/?$/.test(login.pathname)) return null
    const redirect = login.searchParams.get("redirectPath")
    if (!redirect) return null
    const target = new URL(redirect, "https://www.xiaohongshu.com/")
    if (!["http:", "https:"].includes(target.protocol) || target.username || target.password || target.port) return null
    if (!["xiaohongshu.com", "www.xiaohongshu.com"].includes(target.hostname)) return null
    if (!/^\/(?:explore|discovery\/item)\/[\da-f]+\/?$/i.test(target.pathname)) return null
    target.protocol = "https:"
    target.hostname = "www.xiaohongshu.com"
    return target.toString()
  } catch {
    return null
  }
}
