import { LANGUAGE_OPTIONS, TRANSLATION_ENGINE_OPTIONS } from "../constants"
import type {
  BuiltInTranslationEngineKind,
  KnownTranslationEngineKind,
  TranslationEngineConfig,
  TranslatorEngineEntry,
  TranslatorSettings,
} from "../types"
import { isAssistantTranslationAvailable } from "./assistant_translation_engine"
import { PREVIOUS_AI_PROVIDER_LABELS, aiProvider } from "./ai_providers"
import { isExternalEngineConfigured } from "./external_translation_engines"
import { isLocalTranslationAvailable } from "./translation_engine"
import { isInstalledSystemTranslationAvailable, isSystemTranslationAvailable } from "./system_translation_engine"

const STORAGE_KEY = "translator_settings_v2"
const DEFAULT_TARGET_LANGUAGE_CODE = "zh-Hans"
const DEFAULT_SOURCE_LANGUAGE_CODE = "auto"

function builtInEntry(kind: KnownTranslationEngineKind): TranslatorEngineEntry {
  const option = TRANSLATION_ENGINE_OPTIONS.find((item) => item.id === kind)!
  const defaultEnabled = option.isDefault ?? false
  return {
    id: kind,
    kind,
    label: option.label,
    systemImage: option.systemImage,
    enabled: defaultEnabled,
    isBuiltIn: true,
    config: kind === "assistant"
      ? {
          assistantProviderId: "openai",
          assistantCustomProvider: "",
          assistantModelId: "",
        }
      : undefined,
  }
}

function createDefaultSettings(): TranslatorSettings {
  return {
    defaultTargetLanguageCode: DEFAULT_TARGET_LANGUAGE_CODE,
    defaultSourceLanguageCode: DEFAULT_SOURCE_LANGUAGE_CODE,
    engines: [
      builtInEntry("apple_intelligence"),
      builtInEntry("assistant"),
      builtInEntry("system_translation"),
      builtInEntry("system_translation_offline"),
      builtInEntry("google_translate"),
    ],
  }
}

const REQUIRED_BUILT_INS: BuiltInTranslationEngineKind[] = [
  "apple_intelligence",
  "assistant",
  "system_translation",
  "system_translation_offline",
  "google_translate",
]

function storage() {
  return (globalThis as any).Storage
}

function readPrivateSettings(st: any): TranslatorSettings | null | undefined {
  return st?.get?.(STORAGE_KEY) as TranslatorSettings | null | undefined
}

function readSharedSettings(st: any): TranslatorSettings | null | undefined {
  return st?.get?.(STORAGE_KEY, { shared: true }) as TranslatorSettings | null | undefined
}

function writePrivateSettings(st: any, settings: TranslatorSettings) {
  try {
    return typeof st?.set === "function" && st.set(STORAGE_KEY, settings) !== false
  } catch {
    return false
  }
}

function removeSharedSettings(st: any) {
  try {
    st?.remove?.(STORAGE_KEY, { shared: true })
  } catch { }
}

function defaultBuiltInMap() {
  return new Map(REQUIRED_BUILT_INS.map((kind) => [kind, builtInEntry(kind)]))
}

function normalizeDefaultTargetLanguageCode(code: unknown) {
  const normalized = String(code ?? "").trim()
  if (LANGUAGE_OPTIONS.some((item) => item.code === normalized)) {
    return normalized
  }
  return DEFAULT_TARGET_LANGUAGE_CODE
}

function normalizeDefaultSourceLanguageCode(code: unknown) {
  const normalized = String(code ?? "").trim()
  if (normalized === "auto" || LANGUAGE_OPTIONS.some((item) => item.code === normalized)) {
    return normalized
  }
  return DEFAULT_SOURCE_LANGUAGE_CODE
}

function isKnownEngineKind(kind: unknown): kind is KnownTranslationEngineKind {
  return TRANSLATION_ENGINE_OPTIONS.some((item) => item.id === kind)
}

function normalizeEngineSystemImage(value: unknown, fallback: string) {
  const normalized = String(value ?? fallback).trim()
  if (!normalized || normalized === "network") return fallback
  return normalized
}

function normalizeExternalEngineEntry(
  raw: Partial<TranslatorEngineEntry>,
  kind: "ai_api" | "deeplx" | "deepl",
  fallbackLabel: string,
  fallbackSystemImage: string,
  fallbackIdPrefix: string
): TranslatorEngineEntry {
  const label = String(raw.label ?? "").trim() || fallbackLabel
  return {
    id: String(raw.id ?? "").trim() || `${fallbackIdPrefix}_${Date.now().toString(36)}`,
    kind,
    label: kind === "ai_api" ? PREVIOUS_AI_PROVIDER_LABELS[label] ?? label : label,
    systemImage: normalizeEngineSystemImage(raw.systemImage, fallbackSystemImage),
    enabled: raw.enabled ?? false,
    isBuiltIn: false,
    config: raw.config,
  }
}

function normalizeEngineEntry(raw: Partial<TranslatorEngineEntry> | null | undefined): TranslatorEngineEntry | null {
  if (!raw) return null

  if (raw.kind === "ai_api") {
    return normalizeExternalEngineEntry(raw, "ai_api", "AI 接口", "sparkles", "ai_api")
  }

  if (raw.kind === "deeplx") {
    return normalizeExternalEngineEntry(raw, "deeplx", "DeepLX", "d.circle", "deeplx")
  }

  if (raw.kind === "deepl") {
    return normalizeExternalEngineEntry(raw, "deepl", "DeepL", "d.circle", "deepl")
  }

  if (isKnownEngineKind(raw.kind)) {
    const base = builtInEntry(raw.kind)
    return {
      ...base,
      enabled: raw.enabled ?? base.enabled,
      config: raw.kind === "assistant"
        ? {
            ...base.config,
            ...raw.config,
          }
        : raw.config,
    }
  }

  return null
}

export function isEngineAvailable(engine: TranslatorEngineEntry) {
  switch (engine.kind) {
    case "apple_intelligence": return isLocalTranslationAvailable()
    case "assistant": return isAssistantTranslationAvailable()
    case "system_translation": return isSystemTranslationAvailable()
    case "system_translation_offline": return isInstalledSystemTranslationAvailable()
    case "google_translate": return true
    default: return isExternalEngineConfigured(engine)
  }
}

function applyAvailabilityRules(entry: TranslatorEngineEntry): TranslatorEngineEntry {
  if (!entry.enabled) return entry
  // 只强制关闭依赖设备能力的引擎，不修改尚未完成配置的自定义引擎。
  if (entry.kind !== "apple_intelligence" && entry.kind !== "assistant" && entry.kind !== "system_translation_offline") return entry
  return isEngineAvailable(entry) ? entry : { ...entry, enabled: false }
}

function applyAvailabilityRulesToSettings(settings: TranslatorSettings): TranslatorSettings {
  return {
    defaultTargetLanguageCode: normalizeDefaultTargetLanguageCode(settings.defaultTargetLanguageCode),
    defaultSourceLanguageCode: normalizeDefaultSourceLanguageCode(settings.defaultSourceLanguageCode),
    engines: settings.engines.map(applyAvailabilityRules),
  }
}

function migrateLegacySettings(raw: any): TranslatorSettings | null {
  if (!raw || typeof raw !== "object") return null
  if (!Array.isArray(raw.engineOrder) || typeof raw.engineEnabled !== "object") return null

  const engines: TranslatorEngineEntry[] = []
  const order = raw.engineOrder as string[]
  const enabled = raw.engineEnabled as Record<string, boolean>

  for (const kind of order) {
    if (kind !== "apple_intelligence" && kind !== "system_translation") continue
    const entry = builtInEntry(kind)
    entry.enabled = enabled[kind] ?? entry.enabled
    engines.push(entry)
  }

  for (const option of TRANSLATION_ENGINE_OPTIONS) {
    if (!engines.find((item) => item.kind === option.id)) {
      const entry = builtInEntry(option.id)
      entry.enabled = enabled[option.id] ?? entry.enabled
      engines.push(entry)
    }
  }

  return { engines, defaultTargetLanguageCode: DEFAULT_TARGET_LANGUAGE_CODE, defaultSourceLanguageCode: DEFAULT_SOURCE_LANGUAGE_CODE }
}

export function normalizeTranslatorSettings(raw?: Partial<TranslatorSettings> | null): TranslatorSettings {
  const legacy = migrateLegacySettings(raw)
  if (legacy) {
    return applyAvailabilityRulesToSettings({
      ...legacy,
      defaultTargetLanguageCode: DEFAULT_TARGET_LANGUAGE_CODE,
    })
  }

  const defaults = defaultBuiltInMap()
  const normalized: TranslatorEngineEntry[] = []

  // 先补齐并去重，再统一检查一次设备能力，避免构造默认项时重复访问原生接口。
  for (const item of Array.isArray(raw?.engines) ? raw.engines : []) {
    const entry = normalizeEngineEntry(item)
    if (!entry) continue

    if (entry.isBuiltIn) {
      defaults.delete(entry.kind as BuiltInTranslationEngineKind)
    }

    if (!normalized.find((existing) => existing.id === entry.id)) {
      normalized.push(entry)
    }
  }

  for (const entry of defaults.values()) {
    if (entry.kind === "system_translation_offline") {
      const systemIndex = normalized.findIndex((item) => item.kind === "system_translation")
      if (systemIndex >= 0) {
        normalized.splice(systemIndex + 1, 0, entry)
        continue
      }
    }
    normalized.push(entry)
  }

  return applyAvailabilityRulesToSettings({
    defaultTargetLanguageCode: normalizeDefaultTargetLanguageCode(raw?.defaultTargetLanguageCode),
    defaultSourceLanguageCode: normalizeDefaultSourceLanguageCode(raw?.defaultSourceLanguageCode),
    engines: normalized,
  })
}

export function loadTranslatorSettings(): TranslatorSettings {
  const st = storage()
  if (!st?.get) {
    return applyAvailabilityRulesToSettings(createDefaultSettings())
  }

  const privateRaw = readPrivateSettings(st)
  if (privateRaw != null) {
    removeSharedSettings(st)
    return normalizeTranslatorSettings(privateRaw)
  }

  const sharedRaw = readSharedSettings(st)
  if (sharedRaw != null) {
    // 旧版本把配置写进 shared 域，这里迁回脚本私有域，并顺手清掉旧数据。
    const migrated = normalizeTranslatorSettings(sharedRaw)
    if (writePrivateSettings(st, migrated)) removeSharedSettings(st)
    return migrated
  }

  removeSharedSettings(st)
  return applyAvailabilityRulesToSettings(createDefaultSettings())
}

export function saveTranslatorSettings(settings: TranslatorSettings) {
  const st = storage()
  if (!st?.set) return
  if (writePrivateSettings(st, normalizeTranslatorSettings(settings))) {
    removeSharedSettings(st)
  }
}

export function updateEngineEnabled(
  settings: TranslatorSettings,
  engineId: string,
  enabled: boolean
): TranslatorSettings {
  return normalizeTranslatorSettings({
    ...settings,
    engines: settings.engines.map((item) => (
      item.id === engineId
        ? { ...item, enabled }
        : item
    )),
  })
}

export function updateDefaultTargetLanguage(
  settings: TranslatorSettings,
  code: string
): TranslatorSettings {
  return normalizeTranslatorSettings({
    ...settings,
    defaultTargetLanguageCode: code,
  })
}

export function updateDefaultSourceLanguage(
  settings: TranslatorSettings,
  code: string
): TranslatorSettings {
  return normalizeTranslatorSettings({
    ...settings,
    defaultSourceLanguageCode: code,
  })
}

export function updateEngineConfig(
  settings: TranslatorSettings,
  engineId: string,
  config: TranslationEngineConfig
): TranslatorSettings {
  return normalizeTranslatorSettings({
    ...settings,
    engines: settings.engines.map((item) => (
      item.id === engineId
        ? { ...item, config: { ...config } }
        : item
    )),
  })
}

export function reorderEngines(
  settings: TranslatorSettings,
  indices: number[],
  newOffset: number
): TranslatorSettings {
  const movingItems = indices.map((index) => settings.engines[index]).filter(Boolean)
  const next = settings.engines.filter((_, index) => !indices.includes(index))
  next.splice(newOffset, 0, ...movingItems)

  return normalizeTranslatorSettings({
    ...settings,
    engines: next,
  })
}

export function getExecutableEngines(settings: TranslatorSettings) {
  return settings.engines.filter(engine => engine.enabled && isEngineAvailable(engine))
}

export function addAiApiEngine(settings: TranslatorSettings, mode: TranslationEngineConfig["compatibilityMode"] = "custom"): TranslatorSettings {
  const provider = aiProvider(mode)
  return normalizeTranslatorSettings({
    ...settings,
    engines: [
      ...settings.engines,
      {
        id: `ai_api_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        kind: "ai_api",
        label: provider.label,
        systemImage: "sparkles",
        enabled: false,
        isBuiltIn: false,
        config: {
          compatibilityMode: provider.mode,
          baseUrl: provider.baseUrl,
          apiKey: "",
          model: "",
        },
      },
    ],
  })
}

export function addDeepLEngine(settings: TranslatorSettings): TranslatorSettings {
  return normalizeTranslatorSettings({
    ...settings,
    engines: [
      ...settings.engines,
      {
        id: `deepl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        kind: "deepl",
        label: "DeepL",
        systemImage: "d.circle",
        enabled: false,
        isBuiltIn: false,
        config: {
          baseUrl: "https://api-free.deepl.com/v2/translate",
          apiKey: "",
        },
      },
    ],
  })
}

export function removeEngine(
  settings: TranslatorSettings,
  engineId: string
): TranslatorSettings {
  return normalizeTranslatorSettings({
    ...settings,
    engines: settings.engines.filter((item) => item.id !== engineId),
  })
}

export function addDeepLxEngine(settings: TranslatorSettings): TranslatorSettings {
  return normalizeTranslatorSettings({
    ...settings,
    engines: [
      ...settings.engines,
      {
        id: `deeplx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
        kind: "deeplx",
        label: "DeepLX",
        systemImage: "d.circle",
        enabled: false,
        isBuiltIn: false,
        config: {
          baseUrl: "",
        },
      },
    ],
  })
}
