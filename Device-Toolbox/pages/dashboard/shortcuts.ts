// Keep the old storage key. A saved list can predate any of the four dashboard cards.
const cards = new Set(["battery", "apps", "sysmon", "processes"])
const defaults = ["files", "home", "hardware", "sign"]
const alternatives = [...defaults, "containers", "installer", "transfer", "logs"]

export function canFavorite(id: string) {
  return !cards.has(id)
}

export function favoriteIDs(saved: unknown): string[] {
  if (!Array.isArray(saved)) return defaults
  const ids = [...new Set(saved.filter((id): id is string => typeof id === "string"))]
  const replacements = alternatives.filter(id => !ids.includes(id))
  return ids.flatMap(id => {
    if (canFavorite(id)) return [id]
    const next = replacements.shift()
    return next ? [next] : []
  })
}
