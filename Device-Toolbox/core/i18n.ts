import { english } from "./en"
import { traditional } from "./traditional"
import { displayLanguage, type Locale } from "./language"
export { displayLocale } from "./language"

export type Phrase = keyof typeof english

export function localized(phrase: Phrase, language: Locale): string {
  return language === "en" ? english[phrase] : language === "zh-Hant" ? traditional[phrase] : phrase
}

export function tr(phrase: Phrase, ...values: unknown[]): string {
  const text = localized(phrase, displayLanguage())
  return values.length ? text.replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)])) : text
}
