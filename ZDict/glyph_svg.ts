declare const fetch: typeof import("scripting").fetch

export async function loadGlyphSvg(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: url.startsWith("https://img.zdic.net/") ? { Referer: "https://zdic.net/" } : undefined,
    timeout: 12,
  })
  if (!response.ok) throw new Error(`图片请求失败（HTTP ${response.status}）`)
  const svg = (await response.text()).trim().replace(/^<\?xml\s[^?]*\?>\s*/i, "")
  if (!/^<svg\b/i.test(svg) || !/<\/svg>$/i.test(svg)) throw new Error("图片响应不是 SVG")
  return svg
}
