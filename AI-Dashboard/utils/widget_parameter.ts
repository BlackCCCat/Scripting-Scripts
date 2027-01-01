import type { SubscriptionAccount } from "../models/types"
import { PROVIDERS_CATALOG } from "./providers_catalog"

const providerKeys = new Set(PROVIDERS_CATALOG.flatMap(meta =>
  [meta.id, meta.displayName, ...meta.aliases].map(value => value.toLowerCase())
))

// 账号参数在所有供应商之间共用，避免同一个参数指向两个账号或覆盖供应商 ID。
export function widgetParameterError(input: string, accounts: SubscriptionAccount[], accountId?: string) {
  const key = input.trim().toLowerCase()
  if (!key) return
  if (/[\s,，;；"]/.test(key)) return "小组件参数不能包含空格、引号、逗号或分号"
  if (providerKeys.has(key)) return "小组件参数与供应商名称或 ID 冲突，请换一个"
  if (accounts.some(a => a.id !== accountId &&
    (a.id.toLowerCase() === key || a.widgetParameter?.toLowerCase() === key))) {
    return "这个小组件参数已被其他账号使用"
  }
}
