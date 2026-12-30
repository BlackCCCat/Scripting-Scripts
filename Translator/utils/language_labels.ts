import { AUTO_LANGUAGE, LANGUAGE_OPTIONS } from "../constants"

export function targetLanguageLabel(code: string) {
  const option = LANGUAGE_OPTIONS.find(item => item.code === code) ?? LANGUAGE_OPTIONS[0]
  const name = option.promptName === "Simplified Chinese"
    ? "Chinese Simplified"
    : option.promptName === "Traditional Chinese"
      ? "Chinese Traditional"
      : option.promptName
  return `${option.label}-${name}`
}

export function sourceLanguageLabel(code: string) {
  return code === AUTO_LANGUAGE.code ? "自动检测-Auto" : targetLanguageLabel(code)
}
