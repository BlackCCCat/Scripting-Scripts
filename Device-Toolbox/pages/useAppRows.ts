import { useState } from "scripting"

// 只限制创建的行视图。搜索、排序、统计和全选始终使用完整数据。
const batchSize = 60

export function useAppRows<T>(items: T[], filter = "") {
  const [page, setPage] = useState({ filter, limit: batchSize })
  const limit = page.filter === filter ? page.limit : batchSize
  const hasMore = limit < items.length
  const rows = hasMore ? items.slice(0, limit) : items
  // 尾部几行可能同时出现，同一批最多向前推进一次。
  const loadMore = () => setPage(current => current.filter === filter && current.limit > limit
    ? current : { filter, limit: limit + batchSize })
  const onAppear = (index: number) => hasMore && index >= limit - 8 ? loadMore : undefined
  return { rows, total: items.length, onAppear }
}
