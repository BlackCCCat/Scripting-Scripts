export type Language = "system" | "zh" | "en"
const key = "devicekit_language_v1"
const listeners = new Set<() => void>()

export function preference(): Language {
  const value = typeof Storage === "undefined" ? null : Storage.get<string>(key)
  return value === "zh" || value === "en" ? value : "system"
}

export function resolveLanguage(value: Language, locale: string): "zh" | "en" {
  return value === "system" ? (/^zh(?:[-_]|$)/i.test(locale) ? "zh" : "en") : value
}

// Scripting can keep the Home tab, a pushed page and a Live Activity in
// separate render contexts. Read the persisted choice when resolving text.
export function displayLanguage(value = preference()) {
  if (value !== "system") return value
  const locale = typeof Device === "undefined" ? "zh" : Device.preferredLanguages?.[0] || Device.systemLocale || ""
  return resolveLanguage(value, locale)
}

export function isEnglish() { return displayLanguage() === "en" }

export function refreshLanguage() {
  for (const listener of listeners) listener()
}

export function chooseLanguage(value: Language) {
  Storage.set(key, value)
  refreshLanguage()
}

export function subscribeLanguage(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
