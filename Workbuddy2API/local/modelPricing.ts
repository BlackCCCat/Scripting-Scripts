import { t } from "./localization"

type Window = { start: number; end: number }
type Promotion = {
  priority: number
  rate?: number
  factor?: number
  label?: string
  note?: string
  from?: number
  until?: number
  daily?: Window[]
}
export type Offer = { base?: number; limited?: boolean; promotions?: Promotion[] }
export type Price = { rate: number; limited: boolean; base?: number; promotion?: Promotion }
const limitedLabel = /^(限时免费|限時免費|limited[- ]time free)$/i
const freeLabel = /^(免费|免費|free)$/i

function rateOf(raw: unknown): number | undefined {
  if (typeof raw === "number") return Number.isFinite(raw) && raw >= 0 ? raw : undefined
  if (typeof raw !== "string") return
  const match = raw.trim().match(/^[x×]?\s*(\d+(?:\.\d+)?)\s*[x×]?(?:\s*credits?)?$/i)
  if (match && Number.isFinite(Number(match[1]))) return Number(match[1])
}

function minute(raw: unknown): number {
  const match = typeof raw === "string" && raw.match(/^(\d|[01]\d|2[0-3]):([0-5]\d)$/)
  return match ? Number(match[1]) * 60 + Number(match[2]) : -1
}

// 只缓存计费字段。活动可能跨午夜，不能把刷新时的优惠价当成常驻倍率。
export function catalogPromotions(raw: unknown) {
  const byId = new Map<string, Promotion[]>()
  for (const promo of Array.isArray(raw) ? raw : []) {
    if (!Array.isArray(promo?.modelIds)) continue
    // 即使活动停用或时段无法解析，也不要回退到可能已过期的静态徽章。
    const ids = promo.modelIds.filter((id: unknown): id is string => typeof id === "string")
    for (const id of ids) if (!byId.has(id)) byId.set(id, [])
    if (promo.enabled !== true) continue
    const sc = promo.schedule
    const from = sc?.validFrom ? Date.parse(sc.validFrom) : undefined
    const until = sc?.validUntil ? Date.parse(sc.validUntil) : undefined
    if (Number.isNaN(from) || Number.isNaN(until)) continue
    let daily: Window[] | undefined
    if (sc?.daily != null && !Array.isArray(sc.daily)) continue
    if (sc?.daily?.length) {
      if (sc.timezone && sc.timezone !== "Asia/Shanghai") continue
      daily = []
      for (const slot of sc.daily) {
        const start = minute(slot?.start), end = minute(slot?.end)
        if (start >= 0 && end >= 0 && start !== end) daily.push({ start, end })
      }
      if (!daily.length) continue
    }
    const item: Promotion = {
      priority: Number(promo.priority) || 0, from, until, daily,
      rate: rateOf(promo.discount?.discountedCredits), factor: rateOf(promo.discount?.factor),
      label: typeof promo.badge?.label === "string" ? promo.badge.label : undefined,
      note: typeof promo.hover?.textZh === "string" ? promo.hover.textZh : undefined,
    }
    for (const id of ids) byId.get(id)?.push(item)
  }
  return byId
}

export function catalogOffer(credits: unknown, tags: unknown, promotions?: Promotion[]): Offer {
  const labels = Array.isArray(tags) && !promotions ? tags.map(tag => String(tag).replace(/^badge:/i, "").trim()) : []
  if (typeof credits === "string") labels.push(credits.trim())
  const limited = !promotions && labels.some(label => limitedLabel.test(label))
  const free = labels.some(label => freeLabel.test(label))
  return { base: rateOf(credits) ?? (free ? 0 : undefined), limited, promotions }
}

function active(promo: Promotion, now: number): boolean {
  if (promo.from != null && now < promo.from || promo.until != null && now >= promo.until) return false
  if (!promo.daily) return true
  const minutes = (Math.floor(now / 60_000) + 480) % 1440
  return promo.daily.some(({ start, end }) =>
    start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end)
}

function currentPrice(offer: Offer, now: number): Price | undefined {
  const { base, promotions } = offer
  let promotion: Promotion | undefined
  for (const item of promotions ?? []) {
    if ((!promotion || item.priority > promotion.priority) && active(item, now)) promotion = item
  }
  const factor = promotion?.factor
  const promoRate = promotion?.rate ?? (factor === 0 ? 0
    : factor != null && base != null ? Number((base * factor).toPrecision(12)) : undefined)
  const label = promotion?.label?.trim() ?? ""
  const limited = offer.limited || promoRate === 0 || promoRate == null && (limitedLabel.test(label) || freeLabel.test(label))
  const rate = limited ? 0 : promoRate ?? base
  if (rate == null || !Number.isFinite(rate)) return
  return { rate, limited, base, promotion }
}

export function modelPrice(offers: Record<string, Offer> | undefined, uids: string[], now: number): Price | undefined {
  let price: Price | undefined
  for (const uid of uids) {
    const offer = offers?.[uid]
    const next = offer && currentPrice(offer, now)
    if (!next || price && (price.rate !== next.rate || price.limited !== next.limited)) return
    if (!price) price = next
    else if (price.base !== next.base || JSON.stringify(price.promotion) !== JSON.stringify(next.promotion))
      price = { rate: price.rate, limited: price.limited }
  }
  return price
}

export function priceLabel(price: Price): string {
  return price.limited ? t("限时免费") : price.rate === 0 ? t("免费") : `×${price.rate}`
}
