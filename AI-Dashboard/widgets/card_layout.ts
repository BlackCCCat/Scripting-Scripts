/** 大号和特大号的基础行数，同时决定默认展示数量和混排上限。 */
export function widgetStackRows(family: string): 0 | 2 | 3 {
  if (family === "systemLarge") return 2
  if (family === "systemExtraLarge" || family === "systemExtraLargePortrait") return 3
  return 0
}

/** One provider ID keeps the existing stack of automatically paired accounts. */
export function widgetCardLimit(family: string, parameterCount: number) {
  if (family === "systemMedium") return parameterCount > 1 ? 2 : 1
  const rows = widgetStackRows(family)
  return rows ? rows * (parameterCount > 1 ? 2 : 1) : 1
}

/** A small card occupies one column, a medium card two. Fill earlier rows first. */
export function widgetGridRows<T>(accounts: T[], rows: 1 | 2 | 3, wide: boolean) {
  const landscape = rows === 3 && wide
  const rowCount = landscape ? 2 : rows
  const columns = landscape ? 3 : 2
  const fullRows = accounts.length - rowCount * (columns - 1)
  let offset = 0
  return Array.from({ length: rowCount }, (_, index) => {
    const count = index < fullRows ? columns : columns - 1
    const cards = accounts.slice(offset, offset + count)
    offset += count
    return cards.map((account, i) => ({
      account,
      span: count < columns && i === count - 1 ? 2 : 1,
    }))
  })
}
