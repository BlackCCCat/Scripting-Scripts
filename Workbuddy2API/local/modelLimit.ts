export function modelLimit(detail: string): { until: number; reason: string; estimated: boolean } | null {
  const code = detail.match(/"code"\s*:\s*"?(6004|14003|6000)"?/i)?.[1]
  if (!code || code === "6000" && !detail.includes("切换其他模型")) return null
  const reason = (() => { try { const body = JSON.parse(detail); return String(body.msg || body.message || body.error?.message || detail) } catch { return detail } })()
  const time = detail.match(/(?:将在\s*|reset at\s*)(\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d)(?:\s*UTC\+8)?/i)?.[1]
  const parsed = time ? Date.parse(time.replace(" ", "T") + "+08:00") : NaN
  const estimated = !Number.isFinite(parsed) || parsed <= Date.now()
  return { until: estimated ? Date.now() + (code === "14003" ? 60_000 : 600_000) : parsed, reason, estimated }
}
