import type { TranslationRequest, TranslationResult } from "../types"
import { resolveTranslationSourceLanguage } from "./translation_engine"
import { translateChunkedText } from "./translation_chunking"

const SYSTEM_TRANSLATION_CHUNK_LENGTH = 1000

function resolveSystemLanguageCode(code: string) {
  if (code === "auto") return undefined
  if (code === "zh-Hans") return "zh"
  if (code === "zh-Hant") return "zh-Hant"
  return code
}

export function isSystemTranslationAvailable() {
  try {
    return typeof Translation !== "undefined" && !!Translation.shared
  } catch {
    return false
  }
}

type InstalledTranslation = Translation & {
  translateInstalled(options: { text: string; source: string; target?: string }): Promise<string>
}

function installedTranslation(): InstalledTranslation | null {
  try {
    if (!(Number.parseInt(Device.systemVersion, 10) >= 26) || typeof Translation === "undefined") return null
    const shared = Translation.shared as Partial<InstalledTranslation>
    return typeof shared?.translateInstalled === "function" ? shared as InstalledTranslation : null
  } catch {
    return null
  }
}

export function isInstalledSystemTranslationAvailable() {
  return installedTranslation() !== null
}

export function createInstalledSystemTranslationEngine() {
  return {
    async translate(request: TranslationRequest): Promise<TranslationResult> {
      const translation = installedTranslation()
      if (!translation) throw new Error("当前系统或 Scripting 版本不支持离线系统翻译。")

      const source = await resolveTranslationSourceLanguage(request)
      if (!source || source === "auto") {
        throw new Error("无法识别源语言，请手动选择源语言后重试。")
      }

      try {
        return await translateChunkedText(request, {
          maxChunkLength: SYSTEM_TRANSLATION_CHUNK_LENGTH,
          concurrency: 1,
          maxRetries: 0,
          translateChunk: async ({ sourceText }) => {
            const translatedText = await translation.translateInstalled({
              text: sourceText,
              source,
              target: request.targetLanguageCode,
            })
            if (!translatedText.trim()) throw new Error("离线系统翻译没有返回可用译文。")
            return { translatedText: translatedText.trim() }
          },
        })
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        if (Device.isMac) {
          const missing = /not\s*installed|not downloaded|未安装|未下载|尚未下载/i.test(reason)
          const hint = missing ? " 请在「系统设置 → 通用 → 语言与地区 → 翻译语言」检查这两种语言。" : ""
          throw new Error(`离线翻译失败（${source} → ${request.targetLanguageCode}）：${reason}${hint}`)
        }
        throw new Error(`离线系统翻译失败：${reason}。如果尚未安装语言包，请先使用 System Translate 按系统提示下载源语言和目标语言。`)
      }
    },
  }
}

export function createSystemTranslationEngine(translationHost: Translation) {
  return {
    async translate(request: TranslationRequest): Promise<TranslationResult> {
      const sourceCode = await resolveTranslationSourceLanguage(request)
      const source = resolveSystemLanguageCode(sourceCode ?? request.sourceLanguageCode)
      const target = resolveSystemLanguageCode(request.targetLanguageCode)

      return await translateChunkedText(
        request,
        {
          maxChunkLength: SYSTEM_TRANSLATION_CHUNK_LENGTH,
          concurrency: 1,
          maxRetries: 1,
          translateChunk: async (chunkRequest) => {
            const translatedText = await translationHost.translate({
              text: chunkRequest.sourceText,
              source,
              target,
            })

            if (!translatedText.trim()) {
              throw new Error("系统翻译没有返回可用译文。")
            }

            return { translatedText: translatedText.trim() }
          },
        }
      )
    },
  }
}
