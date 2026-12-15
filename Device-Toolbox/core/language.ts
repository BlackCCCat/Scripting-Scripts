type Language = "system" | "zh" | "zh-Hant" | "en"
export type Locale = Exclude<Language, "system">
type LanguageState = { choice: Language; locale: Locale }
const key = "devicekit_language_v1"
const listeners = new Set<(state: LanguageState) => void>()
let current: LanguageState | undefined
let pending: Language | undefined

function normalize(value: unknown): Language {
  return value === "zh" || value === "zh-Hant" || value === "en" ? value : "system"
}

export function resolveLanguage(value: Language, locale: string): Locale {
  if (value !== "system") return value
  const [language, variant] = locale.trim().toLowerCase().split(/[-_]/)
  if (language !== "zh") return "en"
  return variant === "hant" || variant === "tw" || variant === "hk" || variant === "mo" ? "zh-Hant" : "zh"
}

function snapshot(choice: Language): LanguageState {
  if (choice !== "system") return { choice, locale: choice }
  if (typeof Device === "undefined") return { choice, locale: "zh" }
  const preferred = Device.preferredLanguages?.[0]
  const useRegion = preferred?.toLowerCase() === "zh" && /^zh[-_]/i.test(Device.systemLocale)
  return { choice, locale: resolveLanguage(choice, (!useRegion && preferred) || Device.systemLocale || "") }
}

export function preference(): Language {
  const saved = normalize(typeof Storage === "undefined" ? null : Storage.get<string>(key))
  // Storage.set persists in the background. An immediate onAppear may still see the old value.
  if (saved === pending) pending = undefined
  return pending ?? saved
}

// Share one snapshot within a mounted UI. Other contexts (e.g. Live Activities)
// without a UI subscription read their own persisted choice.
export function languageState() {
  if (!listeners.size) return snapshot(preference())
  return current ??= snapshot(preference())
}

export function displayLanguage() { return languageState().locale }

export function displayLocale() {
  const language = displayLanguage()
  return language === "en" ? "en-US" : language === "zh-Hant" ? "zh-TW" : "zh-CN"
}

function publish(next: LanguageState) {
  if (!listeners.size || (current?.choice === next.choice && current.locale === next.locale)) return
  current = next
  for (const listener of listeners) listener(next)
}

export function refreshLanguage() {
  publish(snapshot(preference()))
}

export function chooseLanguage(value: string): boolean {
  const choice = normalize(value)
  if (Storage.set(key, choice) === false) return false
  pending = Storage.get(key) === choice ? undefined : choice
  publish(snapshot(choice))
  return true
}

export function subscribeLanguage(listener: (state: LanguageState) => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (!listeners.size) current = undefined
  }
}
