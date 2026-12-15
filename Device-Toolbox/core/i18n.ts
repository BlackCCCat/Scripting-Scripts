import { english } from "./en"
import { isEnglish } from "./language"
export { isEnglish }

export function tr(phrase: keyof typeof english, ...values: unknown[]): string {
  const text = isEnglish() ? english[phrase] : phrase
  return values.length ? text.replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)])) : text
}
