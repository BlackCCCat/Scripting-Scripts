import type { QuotaWindow } from "../../models/types"

export type JsonObject = Record<string, unknown>

export function asObject(value: unknown): JsonObject | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonObject)
    : null
}

function text(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

function fraction(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null
  const raw = String(value).trim()
  const percent = raw.endsWith("%")
  const digits = percent ? raw.slice(0, -1).trim() : raw
  if (!digits) return null
  const parsed = Number(digits) / (percent ? 100 : 1)
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : null
}

function resetTime(value: unknown): string | undefined {
  if (typeof value !== "number" && typeof value !== "string") return
  const raw = String(value).trim()
  if (!raw) return
  const numeric = Number(raw)
  const date = new Date(Number.isFinite(numeric)
    ? numeric > 1e12 ? numeric : numeric * 1000
    : Date.parse(raw))
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined
}

type Bucket = { remaining: number; resetsAt?: string }
type Period = "fiveHour" | "weekly"
type Group = { name: string; fiveHour?: Bucket; weekly?: Bucket }

function readBucket(data: JsonObject): Bucket | undefined {
  if (data.disabled === true) return
  const resetsAt = resetTime(data.resetTime ?? data.reset_time)
  const value = data.remainingFraction ?? data.remaining_fraction ?? data.remaining
  // Proto3 可能省略零值。仅在有重置时间或完整的桶标识和周期时按耗尽处理。
  const identified = text(data.bucketId, data.bucket_id) && text(data.window)
  const hasReset = resetsAt && Date.parse(resetsAt) > 0
  const remaining = value === undefined && (hasReset || identified) ? 0 : fraction(value)
  if (remaining === null) return
  return { remaining, resetsAt }
}

function addBucket(group: Group, period: Period, bucket: Bucket) {
  const previous = group[period]
  if (!previous || bucket.remaining < previous.remaining) group[period] = bucket
}

function cadence(value: string): Period | undefined {
  if (/5h|hour/i.test(value)) return "fiveHour"
  if (/week|7d/i.test(value)) return "weekly"
}

export type AntigravityProjectInfo = {
  projectId: string | null
  planLabel: string | null
  tierId: string | null
}

function tierName(value: unknown) {
  const tier = asObject(value)
  return text(tier?.id, tier?.name, value)
}

// loadCodeAssist 决定订阅名称。相同的订阅等级可能有不同的可用模型。
export function parseProjectInfo(payload: JsonObject): AntigravityProjectInfo {
  const project = payload.cloudaicompanionProject
  const projectId = text(project, asObject(project)?.id) || null
  const allowed = Array.isArray(payload.allowedTiers) ? payload.allowedTiers : []
  const raw = (tierName(payload.paidTier) ||
    (payload.isWorkspaceUser === true ? "enterprise" : tierName(payload.currentTier)) ||
    tierName(allowed.find(item => asObject(item)?.isDefault || tierName(item) === "free-tier")) ||
    "free-tier"
  ).toLowerCase()

  const workspace = raw.match(/^ws-(.+)-tier$/)
  if (workspace) return { projectId, tierId: raw, planLabel: workspace[1].replace(/-/g, " ").toUpperCase() }
  if (/ultra|helium/.test(raw)) return { projectId, tierId: "ultra", planLabel: "Google AI Ultra" }
  if (/free|starter/.test(raw)) return { projectId, tierId: "free", planLabel: "Antigravity Starter (Free)" }
  if (/pro|premium|advanced/.test(raw)) return { projectId, tierId: "pro", planLabel: "Google AI Pro" }
  if (raw.includes("plus")) return { projectId, tierId: "plus", planLabel: "Google AI Plus" }
  if (/enterprise|standard|business|^gcp_|vertex/.test(raw)) {
    return { projectId, tierId: "enterprise", planLabel: "Enterprise" }
  }
  return { projectId, tierId: null, planLabel: null }
}

function modelId(value: unknown) {
  return text(value).toLowerCase().replace(/^models\//, "")
}

function activeModels(payload: JsonObject | null) {
  const data = asObject(payload?.response) ?? payload ?? {}
  const models = asObject(data.models) ?? data
  const supported = new Set<string>()
  const include = (ids: unknown) => {
    if (Array.isArray(ids)) for (const id of ids) {
      const name = modelId(id)
      if (name) supported.add(name)
    }
  }
  // models 是完整目录，优先采用账号实际下发的推荐、图像及分层模型集合。
  if (Array.isArray(data.agentModelSorts)) {
    for (const sort of data.agentModelSorts) {
      const groups = asObject(sort)?.groups
      if (Array.isArray(groups)) for (const group of groups) include(asObject(group)?.modelIds)
    }
  }
  include(data.imageGenerationModelIds)
  for (const ids of Object.values(asObject(data.tieredModelIds) ?? {})) include(ids)

  const active = new Map<string, JsonObject>()
  for (const [key, value] of Object.entries(models)) {
    const id = modelId(key)
    const model = asObject(value)
    if (!model || model.disabled === true || model.isInternal === true) continue
    if (supported.size && !supported.has(id)) continue
    if (!/^(gemini|claude|gpt)/.test(id) || /[-_]disabled|internal|-exp|-agent$|flash-worker-agy/.test(id)) continue
    if (/^gemini-(?:[12][.-]|3-flash$|3\.5-flash-(extra-)?low|3\.[67]-flash)/.test(id)) continue
    if (id.startsWith("gpt") && !/^gpt-oss-120b(-medium)?$/.test(id) && !supported.has(id)) continue
    if (id.startsWith("claude")) {
      const version = id.match(/(\d+)[.-](\d+)/)
      if (version && (+version[1] < 4 || (+version[1] === 4 && +version[2] < 6))) continue
      if (id.includes("thinking") && /sonnet|5-5/.test(id)) continue
    }
    active.set(id, model)
  }
  return active
}

function dedicatedCode(value: string): string | undefined {
  const name = value.toLowerCase()
  const code = name.match(/gemini[ _-]+(?:[4-9]|\d{2,})(?:\.\d+)?[ _-]+([a-z][a-z0-9]*)/)?.[1]
    ?? name.match(/gemini[ _-]+([a-z][a-z0-9]*)[ _-]+wtu/)?.[1]
    ?? name.match(/(?:^|[ _-])(argon|carbon|neon)(?:$|[ _-])/)?.[1]
  if (code && !/^(pro|flash|ultra|nano|lite|image|agent|preview|thinking|tiered|models?|weekly|quota|pool|default|standard)$/.test(code)) return code
}

function summaryRows(payload: JsonObject | null): unknown[] {
  for (const source of [payload, asObject(payload?.response), asObject(payload?.summary)]) {
    const rows = source?.groups ?? source?.quotaGroups ?? source?.quota_groups
    if (Array.isArray(rows) && rows.length) return rows
  }
  return []
}

function readSummary(
  rows: unknown[],
  models: Map<string, JsonObject>,
  gemini: Group,
  claude: Group,
  dedicated: Group,
) {
  const dedicatedNames = new Map<string, string>()
  const activeCodes = new Set<string>()
  let hasThirdParty = false
  for (const id of models.keys()) {
    if (/^(claude|gpt)/.test(id)) hasThirdParty = true
    const code = dedicatedCode(id)
    if (code) activeCodes.add(code)
  }

  for (const entry of rows) {
    const row = asObject(entry)
    if (!row || row.disabled === true || !Array.isArray(row.buckets)) continue
    const label = text(row.displayName, row.display_name, row.name)
    const groupCode = dedicatedCode(label) ?? (activeCodes.has(label.toLowerCase()) ? label.toLowerCase() : undefined)
    for (const raw of row.buckets) {
      const data = asObject(raw)
      if (!data) continue
      const id = text(data.bucketId, data.bucket_id, data.id)
      const period = cadence(text(data.window)) ?? cadence(id)
      const bucket = readBucket(data)
      if (!bucket || !period) continue
      const bucketLabel = text(data.displayName, data.display_name)
      const shared = /^(gemini|3p)[-_](5h|weekly|7d)$/i.test(id)
      const code = shared ? undefined : groupCode ?? dedicatedCode(bucketLabel) ?? dedicatedCode(id)
      if (code) {
        // 退役型号可能仍有旧的独立桶，不能让它覆盖当前 Gemini 共享额度。
        if (!activeCodes.has(code)) continue
        dedicatedNames.set(code, groupCode ? label : code[0].toUpperCase() + code.slice(1))
        addBucket(dedicated, period, bucket)
      } else if (/claude|gpt|3p/i.test([label, row.id, id, bucketLabel].join(" "))) {
        if (hasThirdParty) addBucket(claude, period, bucket)
      } else {
        addBucket(gemini, period, bucket)
      }
    }
  }

  if (dedicatedNames.size) {
    dedicated.name = [...dedicatedNames.values()].join(" / ")
  }
}

function readModelFallback(models: Map<string, JsonObject>, gemini: Group, claude: Group) {
  const now = Date.now()
  const undated = new Map<Group, Bucket>()
  for (const [id, model] of models) {
    const quota = asObject(model.quotaInfo ?? model.quota_info)
    const bucket = quota && readBucket(quota)
    if (!bucket) continue
    const group = id.startsWith("gemini") ? gemini : claude
    const untilReset = bucket.resetsAt ? Date.parse(bucket.resetsAt) - now : 0
    const period = cadence(text(quota.window, quota.bucketId, quota.bucket_id))
    if (!period && untilReset <= 0) {
      const previous = undated.get(group)
      if (!previous || bucket.remaining < previous.remaining) undated.set(group, bucket)
      continue
    }
    addBucket(group, period ?? (untilReset > 6 * 3600_000 ? "weekly" : "fiveHour"), bucket)
  }
  for (const [group, bucket] of undated) {
    if (!group.weekly && !group.fiveHour) group.fiveHour = bucket
  }
}

// 套餐不决定配额周期。优先读取摘要，仅在整个摘要缺失时才按模型余量汇总。
export function extractQuotaWindows(
  summaryPayload: JsonObject | null,
  modelsPayload: JsonObject | null,
): QuotaWindow[] {
  const models = activeModels(modelsPayload)
  const gemini: Group = { name: "Gemini" }
  const claude: Group = { name: "Claude / GPT" }
  const dedicated: Group = { name: "" }
  const rows = summaryRows(summaryPayload)
  if (rows.length) {
    readSummary(rows, models, gemini, claude, dedicated)
  } else {
    readModelFallback(models, gemini, claude)
  }

  const windows: QuotaWindow[] = []
  for (const [key, group] of [["gemini", gemini], ["claude", claude], ["dedicated", dedicated]] as const) {
    const append = (period: Period, bucket: Bucket, name: string) => {
      const effective = group.weekly?.remaining === 0 ? group.weekly : bucket
      windows.push({
        id: `antigravity:${key}_${period === "fiveHour" ? "5h" : "weekly"}`,
        name,
        period,
        usedPercentage: 100 - effective.remaining * 100,
        resetsAt: effective.resetsAt,
        isExhausted: effective.remaining === 0,
      })
    }
    if (group.fiveHour) append("fiveHour", group.fiveHour, `${group.name} 5小时`)
    if (group.weekly) {
      const name = group === dedicated && !group.fiveHour ? group.name : `${group.name} 周配额`
      append("weekly", group.weekly, name)
    }
  }
  return windows
}
