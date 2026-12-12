export type Language = "system" | "zh" | "en"
const key = "loopback.language"
export function language(): Language {
  const value = Storage.get<string>(key)
  return value === "zh" || value === "en" ? value : "system"
}
export function setLanguage(value: Language) { Storage.set(key, value) }
export function tx(zh: string, en: string): string {
  const choice = language()
  const locale = choice === "system" ? (Device.preferredLanguages?.[0] || Device.systemLocale) : choice
  return /^zh(?:[-_]|$)/i.test(locale) ? zh : en
}
