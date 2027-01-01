import { localize } from "../utils/localization"
import { getProviderMeta } from "../utils/providers_catalog"
import { widgetCardLimit } from "./card_layout"
import type { WidgetAccountData } from "./types"

type Card = Pick<WidgetAccountData, "provider" | "id" | "displayName" | "widgetParameter" | "mergedAccountIds">

export function widgetCardAccountIds(card: Pick<Card, "id" | "mergedAccountIds">): string[] {
  return card.mergedAccountIds ?? [card.id]
}

export function selectWidgetAccounts<T extends Card>(
  accounts: T[],
  parameter: string,
  family: string,
  merge: (accounts: T[]) => T[] = items => items,
): T[] {
  if (!parameter.trim()) return []

  const direct = new Map<string, T>()
  const providers = new Map<string, string>()
  const names = new Map<string, T>()
  function add<V>(map: Map<string, V>, key: string, value: V) {
    const normalized = key.trim().toLowerCase()
    if (normalized && !map.has(normalized)) map.set(normalized, value)
  }
  for (const account of accounts) {
    const meta = getProviderMeta(account.provider)
    if (account.widgetParameter) add(direct, account.widgetParameter, account)
    for (const id of widgetCardAccountIds(account)) add(direct, id, account)
    for (const name of [account.provider, meta.id, meta.displayName, ...meta.aliases]) {
      add(providers, name, meta.id)
      add(providers, localize(name), meta.id)
    }
    // 兼容未设置独立参数的旧账号。
    if (!account.widgetParameter) {
      add(names, account.displayName, account)
      add(names, localize(account.displayName), account)
    }
  }

  const input = parameter.trim().replace(/^"(.*)"$/, "$1").toLowerCase()
  const tokens = input.split(/[,，;；]+/).flatMap(part => {
    const key = part.trim()
    if (!key) return []
    return providers.has(key) || names.has(key) ? [key] : key.split(/\s+/)
  })
  // 点名的账号独立占一张卡，不能被同供应商的自动配对提前合并。
  const targets = tokens.map(key => {
    if (direct.has(key)) return direct.get(key)
    if (providers.has(key)) return undefined
    return names.get(key) ?? (tokens.length === 1 ? accounts.find(a =>
      !a.widgetParameter && (a.displayName.toLowerCase().includes(key) ||
        localize(a.displayName).toLowerCase().includes(key))) : undefined)
  })
  const reserved = new Set(targets.filter(a => a !== undefined))
  const grouped = tokens.some(key => providers.has(key))
    ? merge(accounts.filter(a => !reserved.has(a))) : []
  const medium = family === "systemMedium"
  const limit = widgetCardLimit(family, tokens.length)
  const selected: T[] = []
  const seen = new Set<string>()
  for (const [index, token] of tokens.entries()) {
    const target = targets[index]
    const provider = providers.get(token)
    const candidates = target ? [target] : provider
      ? grouped.filter(a => getProviderMeta(a.provider).id === provider) : []
    for (const card of candidates) {
      const key = medium ? getProviderMeta(card.provider).id : card.id
      if (seen.has(key)) continue
      seen.add(key)
      selected.push(card)
      if (selected.length === limit) return selected
      if (tokens.length > 1) break
    }
  }
  return selected
}
