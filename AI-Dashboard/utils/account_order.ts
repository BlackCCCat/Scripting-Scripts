import type { SubscriptionAccount } from "../models/types"

/** Both drag views supply the insertion offset in the remaining list. */
export function moveAccounts(
  accounts: readonly SubscriptionAccount[],
  indices: number[],
  newOffset: number,
): SubscriptionAccount[] | undefined {
  const moving = indices.map(index => accounts[index]).filter(Boolean)
  if (!moving.length) return
  const remaining = accounts.filter((_, index) => !indices.includes(index))
  const insertAt = Math.max(0, Math.min(remaining.length, newOffset))
  remaining.splice(insertAt, 0, ...moving)
  return remaining
}

export function reorderSublistInMasterByItems(
  master: SubscriptionAccount[],
  sublist: SubscriptionAccount[],
  reorderedSublist: SubscriptionAccount[]
): SubscriptionAccount[] {
  const subIdSet = new Set(sublist.map((a) => a.id))
  let subCursor = 0
  return master.map((item) => {
    if (subIdSet.has(item.id)) {
      const replacement = reorderedSublist[subCursor]
      subCursor++
      return replacement ?? item
    }
    return item
  })
}
