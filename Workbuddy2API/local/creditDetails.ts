export type CreditPackage = {
  name?: string
  total?: number
  remaining?: number
  used?: number
}

export type CreditExpiry = { at: number; remaining: number; kind: "expiry" | "reset" }
export type CreditSchedule = { batches: CreditExpiry[]; complete: boolean }
export type CreditSnapshot = {
  updatedAt: number
  remaining?: number
  unlimited?: boolean
  restricted?: boolean
  packages?: CreditPackage[]
  schedule?: CreditSchedule
  balanceError?: string
  expiryError?: string
}

const day = 86_400_000
const chinaOffset = 8 * 3_600_000
export const beijingDate = (timestamp: number) => new Date(timestamp + chinaOffset).toISOString().slice(0, 10)
export const beijingDateTime = (timestamp: number) => new Date(timestamp + chinaOffset).toISOString().slice(0, 19).replace("T", " ")

export function nonNegativeNumber(value: unknown): number | undefined {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) return
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined
}

function field(row: Record<string, unknown>, key: string): number | undefined {
  return nonNegativeNumber(row[key + "Precise"]) ?? nonNegativeNumber(row[key])
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function creditPackages(rows: unknown[]): CreditPackage[] {
  return rows.map(value => {
    const row = record(value)
    const name = typeof row.PackageName === "string" ? row.PackageName.trim() || undefined : undefined
    let total = field(row, "CycleTotalCapacity")
    let remaining = field(row, "CycleRemainCapacity")
    let used = field(row, "CycleUsedCapacity")
    if (total == null && remaining != null && used != null) total = remaining + used
    if (remaining == null && total != null && used != null && used <= total) remaining = total - used
    if (used == null && total != null && remaining != null && remaining <= total) used = total - remaining
    return { name, total, remaining, used }
  })
}

function expiryDate(value: unknown, beijing: boolean): number | undefined {
  if (typeof value !== "string" || !value.trim()) return
  const text = value.trim().replace(" ", "T")
  const local = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(text)
  if (local && !beijing) return
  if (!local && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) return
  const parsed = Date.parse(local ? text + "+08:00" : text)
  return Number.isFinite(parsed) ? parsed : undefined
}

export function creditSchedule(rows: unknown[], beijing: boolean, now: number, complete = true): CreditSchedule {
  const batches = new Map<string, CreditExpiry>()
  for (const value of rows) {
    const row = record(value)
    const cycle = expiryDate(row.CycleEndTime, beijing)
    const deduction = expiryDate(row.DeductionEndTime, beijing)
    const capacityType = nonNegativeNumber(row.CapacityType)
    const monthly = capacityType != null ? capacityType === 4 : cycle != null && deduction != null && deduction - cycle > 2 * day
    const remaining = field(row, "CycleCapacityRemain") ?? field(row, "CycleRemainCapacity")
      ?? (monthly ? undefined : field(row, "CapacityRemain"))
    if (remaining === 0) continue
    const at = monthly ? cycle ?? deduction : expiryDate(row.ExpiredTime, beijing) ?? cycle
    if (at != null && at <= now) continue
    if (at == null || remaining == null) { complete = false; continue }
    const kind = monthly ? "reset" : "expiry"
    const key = `${at}:${kind}`
    const previous = batches.get(key)
    batches.set(key, { at, kind, remaining: (previous?.remaining ?? 0) + remaining })
  }
  return { batches: [...batches.values()].sort((a, b) => a.at - b.at), complete }
}

export function upcomingCredits(schedule: CreditSchedule | undefined, now: number) {
  if (!schedule) return undefined
  const batches = schedule.batches.filter(item => item.at > now && item.at <= now + 7 * day)
  if (!schedule.complete && !batches.length) return undefined
  return { remaining: batches.reduce((sum, item) => sum + item.remaining, 0), count: batches.length, complete: schedule.complete }
}

export function creditExpiryBreakdown(rows: {
  balance?: number
  upcoming?: ReturnType<typeof upcomingCredits>
}[]) {
  let expiring = 0, later = 0, unknown = 0
  for (const { balance, upcoming } of rows) {
    if (balance == null) continue
    if (!upcoming || upcoming.remaining - balance >= 0.005) {
      unknown += balance
      continue
    }
    const due = Math.min(upcoming.remaining, balance)
    expiring += due
    if (upcoming.complete) later += balance - due
    else unknown += balance - due
  }
  return { expiring, later, unknown }
}
