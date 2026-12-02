import { traditional } from "./traditional"

export type Language = "zh-Hans" | "zh-Hant"
export type LanguagePreference = "system" | Language

const preferenceKey = "wb2api.local.language"
const shared = { shared: true }
const listeners = new Set<() => void>()
let preference: LanguagePreference | undefined
let lastLanguage: Language | undefined

export function isLanguagePreference(value: unknown): value is LanguagePreference {
  return value === "system" || value === "zh-Hans" || value === "zh-Hant"
}

export function systemLanguage(tag: string): Language {
  const [language, ...parts] = tag.toLowerCase().split(/[-_]/)
  return ["yue", "zh"].includes(language) && !parts.includes("hans")
    && (language === "yue" || parts.some(part => ["hant", "tw", "hk", "mo"].includes(part)))
    ? "zh-Hant" : "zh-Hans"
}

export function languagePreference(): LanguagePreference {
  if (preference !== undefined) return preference
  try {
    const saved = Storage.get<LanguagePreference>(preferenceKey, shared)
    preference = isLanguagePreference(saved) ? saved : "system"
  } catch { preference = "system" }
  return preference
}

function resolveLanguage(): Language {
  const preferred = languagePreference()
  if (preferred !== "system") return preferred
  return typeof Device === "undefined" ? "zh-Hans"
    : systemLanguage(Device.preferredLanguages?.[0] || Device.systemLanguageTag || Device.systemLocale || "")
}

export function currentLanguage(): Language {
  return lastLanguage ??= resolveLanguage()
}

export function refreshLanguage(): boolean {
  const next = resolveLanguage()
  if (lastLanguage === next) return false
  lastLanguage = next
  for (const listener of listeners) listener()
  return true
}

export function setLanguagePreference(next: LanguagePreference): void {
  if (languagePreference() === next) return
  if (!Storage.set(preferenceKey, next, shared)) throw new Error("无法保存语言设置")
  preference = next
  lastLanguage = resolveLanguage()
  for (const listener of listeners) listener()
}

export function subscribeLanguage(listener: () => void): () => void {
  currentLanguage()
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

type Translator = {
  (text: string): string
  (parts: TemplateStringsArray, ...values: unknown[]): string
}

const interpolate = (template: string, values: unknown[]) =>
  template.replace(/\{(\d+)\}/g, (_, index: string) => String(values[Number(index)]))

const traditionalText = (text: string) => Object.hasOwn(traditional, text) ? traditional[text] : text

export function translatorFor(language: Language): Translator {
  return (text, ...values) => translate(language, text, values)
}

function translate(language: Language, text: string | TemplateStringsArray, values: unknown[]): string {
  if (typeof text === "string") return language === "zh-Hant" ? traditionalText(text) : text
  const key = text.reduce((result, part, index) => index ? result + `{${index - 1}}` + part : part, "")
  const translated = language === "zh-Hant" ? traditionalText(key) : key
  return interpolate(translated, values)
}

export const t: Translator = (text, ...values) => translate(currentLanguage(), text, values)

const quote = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const knownTemplates = Object.keys(traditional)
  .filter(key => /\{\d+\}/.test(key))
  .sort((a, b) => b.replace(/\{\d+\}/g, "").length - a.replace(/\{\d+\}/g, "").length)
  .map(key => ({
    key,
    pattern: new RegExp("^" + key.split(/\{\d+\}/g).map(quote).join("([\\s\\S]*?)") + "$"),
  }))

// Local messages are stored in Simplified Chinese. Translate known wording at presentation,
// leaving the embedded user names, IDs and arbitrary upstream messages intact.
export function localizeMessage(value: string, language = currentLanguage()): string {
  if (language !== "zh-Hant" || !/\p{Script=Han}/u.test(value)) return value
  if (Object.hasOwn(traditional, value)) return traditional[value]
  if (value.includes("\n")) return value.split("\n").map(line => localizeMessage(line, language)).join("\n")
  for (const { key, pattern } of knownTemplates) {
    const match = pattern.exec(value)
    if (match) {
      const args = match.slice(1)
      // Inner errors are still in the source language when passed through as details.
      if (key.endsWith("：{" + (args.length - 1) + "}") && args.at(-1) !== value) {
        args[args.length - 1] = localizeMessage(args.at(-1) ?? "", language)
      }
      return interpolate(traditional[key], args)
    }
  }
  if (value.includes("；")) return value.split("；").map(part => localizeMessage(part, language)).join("；")
  const detail = /^(.+?[：:]\s*)(.+)$/.exec(value)
  if (detail) return detail[1] + localizeMessage(detail[2], language)
  return value
}

type AlertOptions = Exclude<Parameters<typeof Dialog.alert>[0], string>
type ConfirmOptions = Exclude<Parameters<typeof Dialog.confirm>[0], string>

export function localizedAlert(options: AlertOptions) {
  return Dialog.alert({ ...options, title: options.title && localizeMessage(options.title),
    message: options.message && localizeMessage(options.message), buttonLabel: t("确定") })
}

export function localizedConfirm(options: ConfirmOptions) {
  return Dialog.confirm({ ...options, title: options.title && localizeMessage(options.title),
    message: options.message && localizeMessage(options.message),
    confirmLabel: options.confirmLabel ? localizeMessage(options.confirmLabel) : t("确定"),
    cancelLabel: options.cancelLabel ? localizeMessage(options.cancelLabel) : t("取消") })
}
