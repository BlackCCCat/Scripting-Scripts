import {
  Button,
  Group,
  HStack,
  Image,
  List,
  Menu,
  Navigation,
  Picker,
  ProgressView,
  Section,
  Text,
  TextField,
  VStack,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "scripting"
import type { PresentationDetent } from "scripting"

import { AUTO_LANGUAGE, LANGUAGE_OPTIONS } from "../constants"
import type {
  EngineTranslationState,
  LanguageOption,
  TranslationProgressCallbacks,
  TranslatorEngineEntry,
} from "../types"
import { createAssistantTranslationEngine } from "../utils/assistant_translation_engine"
import {
  createTranslationEngine,
  detectSourceLanguageCode,
  resolveTranslationSourceLanguage,
  SAME_LANGUAGE_MESSAGE,
} from "../utils/translation_engine"
import { translateWithExternalEngine } from "../utils/external_translation_engines"
import {
  createInstalledSystemTranslationEngine,
  createSystemTranslationEngine,
} from "../utils/system_translation_engine"
import { finishTranslation } from "../utils/translation_session"
import {
  getExecutableEngines,
  isEngineAvailable,
  loadTranslatorSettings,
  saveTranslatorSettings,
  updateEngineEnabled,
} from "../utils/translator_settings"
import {
  historyEngineResult, historyResults, saveTranslationHistory, updateHistoryResult,
  type HistoryEngineResult,
} from "../utils/translation_history"
import { EngineIcon } from "./EngineIcon"
import { TranslationHistoryView } from "./TranslationHistoryView"

type TranslationPanelProps = {
  inputText?: string | null
  allowsReplacement: boolean
  editableSource?: boolean
  embedded?: boolean
  hideTextPreviews?: boolean
  liveResults?: boolean
  deferSettings?: boolean
  onLog?: (message: string, info?: Record<string, unknown>) => void
  navigationTitle?: string
  showDismissButton?: boolean
  showsScrollContentBackground?: boolean
  settingsRefreshKey?: number
}

function summarizeText(text: string, maxLength = 48) {
  const normalized = String(text ?? "").replace(/\s+/g, " ").trim()
  if (!normalized) return ""
  return normalized.length > maxLength
    ? `${normalized.slice(0, maxLength)}...`
    : normalized
}

function logToConsole(message: string, payload?: Record<string, unknown>) {
  if (payload) {
    console.log(`[Translator] ${message}`, payload)
    return
  }
  console.log(`[Translator] ${message}`)
}

function assistantLogOptions(engine: { kind?: string; config?: any }) {
  if (engine.kind !== "assistant") return {}

  const providerId = String(engine.config?.assistantProviderId ?? "openai").trim() || "openai"
  const customProvider = String(engine.config?.assistantCustomProvider ?? "").trim()
  const modelId = String(engine.config?.assistantModelId ?? "").trim()

  return {
    provider: providerId === "custom" ? `{ custom: "${customProvider}" }` : providerId,
    modelId: modelId || "(default)",
  }
}

function withHaptic(action: () => void | Promise<void>) {
  return () => {
    try {
      HapticFeedback.lightImpact()
    } catch {}
    void action()
  }
}

function pickerLabel(option: LanguageOption) {
  if (option.code === AUTO_LANGUAGE.code) {
    return "自动检测-Auto"
  }

  return `${option.label}-${option.promptName}`
}

function LanguageMenu(props: {
  title: string
  value: string
  selectedLabel: string
  onChanged: (value: string) => void
  options: LanguageOption[]
  alignment?: "leading" | "trailing"
}) {
  const align = props.alignment ?? "leading"
  return (
    <Menu
      label={
        <HStack spacing={4}>
          <Text
            font="subheadline"
            foregroundStyle="secondaryLabel"
            lineLimit={1}
            truncationMode="tail"
            allowsTightening
            multilineTextAlignment={align}
          >
            {props.selectedLabel}
          </Text>
          <Image
            systemName="chevron.down"
            font="caption2"
            foregroundStyle="tertiaryLabel"
          />
        </HStack>
      }
    >
      <Picker
        title={props.title}
        value={props.value}
        onChanged={props.onChanged}
      >
        {props.options.map((option) => (
          <Text key={option.code} tag={option.code}>
            {pickerLabel(option)}
          </Text>
        ))}
      </Picker>
    </Menu>
  )
}

function CopyableTextRow(props: {
  text: string
  emptyText?: string
  foregroundStyle?: any
  lineLimit?: number
  extraMenuButtons?: Array<{
    title: string
    systemImage: string
    action: () => void | Promise<void>
  }>
  canReplace?: boolean
  onTapWhenEmpty?: () => void | Promise<void>
  onRetranslate?: () => void | Promise<void>
  onReplace?: () => void | Promise<void>
}) {
  const hasText = props.text.trim().length > 0
  const hasMenu = hasText || !!props.onRetranslate || (!!props.onReplace && !!props.canReplace) || !!props.extraMenuButtons?.length
  const copyAction = withHaptic(async () => {
    if (!hasText) return
    await Pasteboard.setString(props.text)
    try {
      HapticFeedback.notificationSuccess()
    } catch {}
  })
  const emptyTapAction = props.onTapWhenEmpty ? withHaptic(props.onTapWhenEmpty) : undefined

  return (
    <Text
      onTapGesture={hasText ? copyAction : emptyTapAction}
      contextMenu={hasMenu ? {
        menuItems: (
          <Group>
            {hasText ? (
              <Button
                title="复制"
                systemImage="doc.on.doc"
                action={withHaptic(async () => {
                  await Pasteboard.setString(props.text)
                })}
              />
            ) : null}
            {props.onRetranslate ? (
              <Button
                title="重译"
                systemImage="arrow.clockwise"
                action={withHaptic(props.onRetranslate)}
              />
            ) : null}
            {props.onReplace ? (
              <Button
                title="替换原文"
                systemImage="rectangle.and.pencil.and.ellipsis"
                disabled={!props.canReplace}
                action={withHaptic(props.onReplace)}
              />
            ) : null}
            {props.extraMenuButtons?.map((item) => (
              <Button
                key={`${item.title}-${item.systemImage}`}
                title={item.title}
                systemImage={item.systemImage}
                action={withHaptic(item.action)}
              />
            ))}
          </Group>
        ),
      } : undefined}
      frame={{ maxWidth: "infinity", alignment: "leading" as any }}
      contentShape={{
        kind: "interaction",
        shape: "rect",
      }}
      multilineTextAlignment="leading"
      selectionDisabled={false}
      foregroundStyle={props.foregroundStyle}
      lineLimit={props.lineLimit}
      truncationMode="tail"
    >
      {hasText ? props.text : (props.emptyText || "")}
    </Text>
  )
}

export function shouldCollapseSourceText(text: string) {
  const normalized = String(text ?? "").trim()
  if (!normalized) return false
  if (normalized.length > 110) return true

  const lines = normalized.split(/\r?\n/)
  if (lines.length > 2) return true
  if (lines.some((line) => line.trim().length > 56)) return true
  return false
}

// 多个引擎共用浮窗的刷新时钟，只合并中间文本，最终结果仍由各引擎直接提交。
function createStreamBuffer(publish: (updates: Map<string, string>) => void) {
  const pending = new Map<string, { text: string; current: () => boolean }>()
  let timer: number | undefined
  let lastFlush = 0

  function flush() {
    timer = undefined
    const updates = new Map<string, string>()
    for (const [id, item] of pending) {
      if (item.current()) updates.set(id, item.text)
    }
    pending.clear()
    if (!updates.size) return
    lastFlush = Date.now()
    publish(updates)
  }

  function clear() {
    if (timer != null) clearTimeout(timer)
    timer = undefined
    pending.clear()
    lastFlush = 0
  }

  return {
    clear,
    push(id: string, text: string, current: () => boolean) {
      pending.set(id, { text, current })
      if (timer != null) return
      const delay = 50 - (Date.now() - lastFlush)
      if (delay <= 0) flush()
      else timer = setTimeout(flush, delay)
    },
    finish(id: string, current: () => boolean) {
      // 旧任务结束时不能删除同一引擎的新一轮重译。
      if (pending.get(id)?.current === current) pending.delete(id)
      if (!pending.size) clear()
    },
  }
}

export function usePanelTranslation(props: TranslationPanelProps) {
  const logTranslationEvent = props.onLog ?? logToConsole
  const [settings, setSettings] = useState(() => props.deferSettings ? null : loadTranslatorSettings())
  const [draftSourceText, setDraftSourceText] = useState(() => props.inputText ?? "")
  const sourceText = props.editableSource ? draftSourceText : (props.inputText ?? "")
  const hasInput = settings != null && sourceText.trim().length > 0
  const hasLongInput = sourceText.length > 700
  const [sourceLanguageCode, setSourceLanguageCode] = useState(() => settings?.defaultSourceLanguageCode ?? AUTO_LANGUAGE.code)
  const [targetLanguageCode, setTargetLanguageCode] = useState(() => settings?.defaultTargetLanguageCode ?? "")
  const [systemTranslationHost] = useState(() => new Translation())
  const [errorText, setErrorText] = useState("")
  const [engineResults, setEngineResults] = useState<EngineTranslationState[]>([])
  const [stream] = useState(() => props.liveResults ? createStreamBuffer(updates => {
    setEngineResults(results => results.map(item => {
      const text = updates.get(item.engineId)
      return text == null || !item.isTranslating || text === item.translatedText
        ? item
        : { ...item, translatedText: text }
    }))
  }) : null)
  const [isSourceExpanded, setIsSourceExpanded] = useState(false)
  const requestIdRef = useRef(0)
  const detectionRef = useRef<{ text: string; result: ReturnType<typeof detectSourceLanguageCode> } | null>(null)
  const historyIdRef = useRef<string | null>(null)
  const historyWriteRef = useRef<Promise<void> | null>(null)
  const targetTouchedRef = useRef(false)
  // 浮窗可在请求进行中切换引擎。每轮独立跟踪被替换的任务与先于整批完成的结果。
  const batchRef = useRef<{
    versions: Map<string, number>
    pending: Map<string, HistoryEngineResult>
    collecting: boolean
  } | null>(null)
  const [appleEngine] = useState(() => createTranslationEngine())
  const [systemEngine] = useState(() => createSystemTranslationEngine(systemTranslationHost))
  const [installedSystemEngine] = useState(() => createInstalledSystemTranslationEngine())

  // 浮窗连续输入和流式返回只改变内容，不必逐帧重新查询原生引擎。
  const availableEngines = useMemo(() => props.liveResults && settings
    ? settings.engines.filter(isEngineAvailable)
    : [], [props.liveResults, settings])
  const visibleEngines = props.liveResults
    ? availableEngines.filter(engine => engine.enabled)
    : settings ? getExecutableEngines(settings) : []

  const currentEngines = useEffectEvent(() => visibleEngines)

  // Mac 浮窗自动切换目标语言和各引擎共用同一次检测，避免短文本反复唤起本地模型。
  function detectSource(text: string) {
    if (!props.liveResults) return detectSourceLanguageCode(text)
    if (detectionRef.current?.text !== text) {
      detectionRef.current = { text, result: detectSourceLanguageCode(text) }
    }
    return detectionRef.current.result
  }

  function createLoadingStates(engines: TranslatorEngineEntry[]): EngineTranslationState[] {
    return engines.map((engine) => ({
      engineId: engine.id,
      engineName: engine.label,
      translatedText: "",
      errorText: "",
      isTranslating: true,
    }))
  }

  async function translateEngine(engine: TranslatorEngineEntry, isCurrent: () => boolean) {
    const interval = hasLongInput ? 600 : 150
    let lastUpdateAt = 0
    let finished = false
    function onPartialText(text: string) {
      if (finished || !isCurrent()) return
      if (stream) return stream.push(engine.id, text, isCurrent)
      const now = Date.now()
      if (now - lastUpdateAt < interval) return
      lastUpdateAt = now
      setEngineResults(results => results.map(item => item.engineId === engine.id
        ? { ...item, translatedText: text, errorText: "", isTranslating: true }
        : item))
    }
    try {
      return await runEngineRequest(engine, { onPartialText })
    } finally {
      finished = true
      stream?.finish(engine.id, isCurrent)
    }
  }

  async function runEngineRequest(engine: TranslatorEngineEntry, options: TranslationProgressCallbacks) {
    const request = {
      sourceText,
      sourceLanguageCode,
      targetLanguageCode,
    }
    const detectedSource = await resolveTranslationSourceLanguage(request, detectSource)
    const resolvedRequest = detectedSource
      ? { ...request, sourceLanguageCode: detectedSource }
      : request

    const result = engine.kind === "apple_intelligence"
      ? await appleEngine.translate(resolvedRequest, options)
      : engine.kind === "assistant"
        ? await createAssistantTranslationEngine(engine.config).translate(resolvedRequest, options, hasLongInput ? 1 : 2)
        : engine.kind === "system_translation"
          ? await systemEngine.translate(props.liveResults ? resolvedRequest : request)
          : engine.kind === "system_translation_offline"
            ? await installedSystemEngine.translate(resolvedRequest)
            : await translateWithExternalEngine(
              engine,
              engine.kind === "ai_api" ? resolvedRequest : request,
              options,
              hasLongInput ? 1 : 2
            )

    return {
      engineId: engine.id,
      engineName: engine.label,
      translatedText: result.translatedText,
      errorText: "",
      isTranslating: false,
    } satisfies EngineTranslationState
  }

  useEffect(() => {
    if (!props.editableSource) return
    setDraftSourceText(props.inputText ?? "")
  }, [props.editableSource, props.inputText])

  useEffect(() => {
    if (props.deferSettings || (settings && props.settingsRefreshKey == null)) return

    const nextSettings = loadTranslatorSettings()
    setSourceLanguageCode(nextSettings.defaultSourceLanguageCode)
    setTargetLanguageCode(nextSettings.defaultTargetLanguageCode)
    setSettings(nextSettings)
    setErrorText("")
    setEngineResults([])
    targetTouchedRef.current = false
  }, [props.deferSettings, props.settingsRefreshKey])

  function saveResults(results: HistoryEngineResult[], createdAt: number) {
    if (!results.length) return
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`
    historyIdRef.current = id
    historyWriteRef.current = saveTranslationHistory({
      id, createdAt, sourceText, sourceLanguageCode, targetLanguageCode, results,
    }).catch((error) => {
      console.error("[Translator] 保存翻译历史失败", error)
    })
    return historyWriteRef.current
  }

  const runTranslation = useEffectEvent(async () => {
    if (!settings || !hasInput) return
    batchRef.current = null

    if (
      sourceLanguageCode === AUTO_LANGUAGE.code &&
      !targetTouchedRef.current &&
      settings.defaultTargetLanguageCode === "zh-Hans"
    ) {
      const pendingRequestId = ++requestIdRef.current
      const detected = await detectSource(sourceText)
      if (pendingRequestId !== requestIdRef.current || targetTouchedRef.current) return
      const nextTarget = detected === "zh-Hans" || detected === "zh-Hant"
        ? "en"
        : detected === "en"
          ? "zh-Hans"
          : targetLanguageCode
      if (nextTarget !== targetLanguageCode) {
        logTranslationEvent("自动切换默认目标语言", {
          detectedSourceLanguageCode: detected,
          nextTargetLanguageCode: nextTarget,
        })
        setTargetLanguageCode(nextTarget)
        return
      }
    }

    // 语言检测期间开关也可能变化，发出请求前再取一次实际启用列表。
    const engines = currentEngines()
    const requestId = ++requestIdRef.current
    historyIdRef.current = null
    historyWriteRef.current = null
    const batch = {
      versions: new Map<string, number>(),
      pending: new Map<string, HistoryEngineResult>(),
      collecting: engines.length > 0,
    }
    batchRef.current = batch
    if (!engines.length) {
      logTranslationEvent("没有可执行的翻译引擎", {
        sourceLanguageCode,
        targetLanguageCode,
      })
      setEngineResults([])
      setErrorText("没有启用且可用的翻译引擎。")
      return
    }

    if (
      sourceLanguageCode !== AUTO_LANGUAGE.code &&
      sourceLanguageCode === targetLanguageCode
    ) {
      batch.collecting = false
      logTranslationEvent("源语言和目标语言相同，已拦截翻译", {
        sourceLanguageCode,
        targetLanguageCode,
      })
      setEngineResults(engines.map((engine) => ({
        engineId: engine.id,
        engineName: engine.label,
        translatedText: "",
        errorText: SAME_LANGUAGE_MESSAGE,
        isTranslating: false,
      })))
      setErrorText(SAME_LANGUAGE_MESSAGE)
      return
    }

    const startedAt = Date.now()
    setErrorText("")
    setEngineResults(createLoadingStates(engines))
    logTranslationEvent("开始翻译", {
      requestId,
      sourceLength: sourceText.length,
      sourcePreview: props.hideTextPreviews ? undefined : summarizeText(sourceText),
      sourceLanguageCode,
      targetLanguageCode,
      engines: engines.map((engine) => ({
        engineName: engine.label,
        ...assistantLogOptions(engine),
      })),
    })

    try {
      // 扩展进程保留长文本串行策略，Mac 浮窗允许多路同时输出。
      const runEngine = async (engine: TranslatorEngineEntry) => {
        const isCurrent = () => requestId === requestIdRef.current && !batch.versions.has(engine.id)
        if (!isCurrent()) return null
        const engineStartedAt = Date.now()
        logTranslationEvent("引擎开始翻译", {
          requestId,
          engineId: engine.id,
          engineName: engine.label,
          ...assistantLogOptions(engine),
        })
        try {
          const result = await translateEngine(engine, isCurrent)
          if (!isCurrent()) return null
          logTranslationEvent("引擎翻译成功", {
            requestId,
            engineId: engine.id,
            engineName: engine.label,
            ...assistantLogOptions(engine),
            elapsedMs: Date.now() - engineStartedAt,
            translatedLength: result.translatedText.length,
            translatedPreview: props.hideTextPreviews ? undefined : summarizeText(result.translatedText),
          })

          setEngineResults((current) => current.map((item) => (
            item.engineId === engine.id ? result : item
          )))
          return result
        } catch (error) {
          if (!isCurrent()) return null
          const message = error instanceof Error ? error.message : String(error)
          if (props.onLog) props.onLog("引擎翻译失败", { engineName: engine.label, elapsedMs: Date.now() - engineStartedAt })
          else console.error(`[Translator] 引擎翻译失败`, {
            requestId,
            engineId: engine.id,
            engineName: engine.label,
            ...assistantLogOptions(engine),
            elapsedMs: Date.now() - engineStartedAt,
            error: message,
          })

          const failed = {
            engineId: engine.id,
            engineName: engine.label,
            translatedText: "",
            errorText: message,
            isTranslating: false,
          } satisfies EngineTranslationState
          setEngineResults((current) => current.map((item) => (
            item.engineId === engine.id ? failed : item
          )))
          return failed
        }
      }
      const settled: PromiseSettledResult<EngineTranslationState | null>[] = []
      let nextEngineIndex = 0
      const concurrency = props.liveResults ? 4 : hasLongInput ? 1 : 2
      await Promise.all(Array.from({ length: Math.min(concurrency, engines.length) }, async () => {
        while (nextEngineIndex < engines.length && requestId === requestIdRef.current) {
          const index = nextEngineIndex++
          try {
            settled[index] = { status: "fulfilled", value: await runEngine(engines[index]) }
          } catch (reason) {
            settled[index] = { status: "rejected", reason }
          }
        }
      }))

      if (requestId !== requestIdRef.current) return
      const results = historyResults(engines, settled).filter((item) => !batch.versions.has(item.engineId))
      results.push(...batch.pending.values())
      batch.pending.clear()
      batch.collecting = false
      await saveResults(results, startedAt)
      logTranslationEvent("翻译完成", {
        requestId,
        elapsedMs: Date.now() - startedAt,
      })
      try {
        HapticFeedback.notificationSuccess()
      } catch {}
    } catch (error) {
      if (requestId !== requestIdRef.current) return
      const message = error instanceof Error ? error.message : String(error)
      if (props.onLog) props.onLog("翻译流程失败", { elapsedMs: Date.now() - startedAt })
      else console.error(`[Translator] 翻译流程失败`, {
        requestId,
        elapsedMs: Date.now() - startedAt,
        error: message,
      })
      setErrorText(message)
      try {
        HapticFeedback.notificationError()
      } catch {}
    }
  })

  useEffect(() => {
    if (!hasInput) {
      // 切回原文编辑时，语言检测可能还未结束，此时尚未创建批次。
      requestIdRef.current += 1
      detectionRef.current = null
      if (batchRef.current) setEngineResults([])
      batchRef.current = null
      return
    }
    void runTranslation()
    if (!stream) return
    return () => {
      requestIdRef.current += 1
      stream.clear()
    }
  }, [hasInput, runTranslation, sourceLanguageCode, sourceText, targetLanguageCode, stream])

  useEffect(() => {
    targetTouchedRef.current = false
    setIsSourceExpanded(false)
  }, [sourceText])

  const selectSourceLanguage = useEffectEvent((code: string) => {
    setSourceLanguageCode(code)
    setErrorText("")
  })

  const selectTargetLanguage = useEffectEvent((code: string) => {
    targetTouchedRef.current = true
    setTargetLanguageCode(code)
    setErrorText("")
  })

  const useTranslation = useEffectEvent(async (translatedText: string) => {
    if (!translatedText || !props.allowsReplacement) return
    finishTranslation(translatedText)
  })

  const toggleSourceExpanded = useEffectEvent(() => {
    setIsSourceExpanded((current) => !current)
  })

  const rerunSingleEngine = useEffectEvent(async (engineId: string, added?: TranslatorEngineEntry) => {
    const engine = added ?? visibleEngines.find((item) => item.id === engineId)
    const batch = batchRef.current
    if (!engine || !hasInput || !batch) return

    const requestId = requestIdRef.current
    const version = (batch.versions.get(engineId) ?? 0) + 1
    batch.versions.set(engineId, version)
    const isCurrent = () => requestId === requestIdRef.current && version === batch.versions.get(engineId)
    const startedAt = Date.now()
    setErrorText("")
    setEngineResults((current) => {
      if (!current.some((item) => item.engineId === engineId)) {
        return [...current, ...createLoadingStates([engine])]
      }
      return current.map((item) => item.engineId === engineId
        ? { ...item, isTranslating: true, errorText: "" }
        : item)
    })
    logTranslationEvent("单引擎重试开始", {
      requestId,
      engineId,
      engineName: engine.label,
      ...assistantLogOptions(engine),
      sourceLanguageCode,
      targetLanguageCode,
    })

    let result: EngineTranslationState
    try {
      result = await translateEngine(engine, isCurrent)
      if (!isCurrent()) return
      logTranslationEvent("单引擎重试成功", {
        requestId,
        engineId,
        engineName: engine.label,
        ...assistantLogOptions(engine),
        elapsedMs: Date.now() - startedAt,
        translatedLength: result.translatedText.length,
        translatedPreview: props.hideTextPreviews ? undefined : summarizeText(result.translatedText),
      })
    } catch (error) {
      if (!isCurrent()) return
      const message = error instanceof Error ? error.message : String(error)
      if (props.onLog) props.onLog("单引擎重试失败", { engineName: engine.label, elapsedMs: Date.now() - startedAt })
      else console.error("[Translator] 单引擎重试失败", {
        requestId, engineId, engineName: engine.label, ...assistantLogOptions(engine),
        elapsedMs: Date.now() - startedAt, error: message,
      })
      result = {
        engineId, engineName: engine.label, translatedText: "", errorText: message, isTranslating: false,
      }
    }

    setEngineResults((current) => current.map((item) => item.engineId === engineId ? result : item))
    const record = historyEngineResult(engine, result)
    const historyId = historyIdRef.current
    if (batch.collecting) {
      batch.pending.set(engineId, record)
    } else if (historyId) {
      try {
        await historyWriteRef.current
        if (isCurrent()) await updateHistoryResult(historyId, record)
      } catch (error) {
        console.error("[Translator] 更新翻译历史失败", error)
      }
    } else if (sourceLanguageCode !== targetLanguageCode) {
      await saveResults([record], startedAt)
    }
    try {
      if (result.errorText) HapticFeedback.notificationError()
      else HapticFeedback.notificationSuccess()
    } catch {}
  })

  function toggleEngine(engineId: string, enabled: boolean) {
    const next = updateEngineEnabled(loadTranslatorSettings(), engineId, enabled)
    const engine = next.engines.find((entry) => entry.id === engineId)
    if (!engine || engine.enabled !== enabled) return
    saveTranslatorSettings(next)
    setSettings(next)

    const batch = batchRef.current
    if (!hasInput || !batch) return
    if (enabled) {
      void rerunSingleEngine(engineId, engine)
    } else {
      batch.versions.set(engineId, (batch.versions.get(engineId) ?? 0) + 1)
      batch.pending.delete(engineId)
      setEngineResults((current) => current.filter((item) => item.engineId !== engineId))
    }
  }

  return {
    settingsReady: settings != null, availableEngines, toggleEngine,
    sourceText, hasInput, draftSourceText, setDraftSourceText, isSourceExpanded, toggleSourceExpanded,
    sourceLanguageCode, targetLanguageCode, selectSourceLanguage, selectTargetLanguage,
    visibleEngines, engineResults, errorText, setErrorText, rerunSingleEngine,
    systemTranslationHost, historyWriteRef, useTranslation,
  }
}

export function TranslationPanel(props: TranslationPanelProps) {
  const {
    sourceText, hasInput, draftSourceText, setDraftSourceText, isSourceExpanded, toggleSourceExpanded,
    sourceLanguageCode, targetLanguageCode, selectSourceLanguage, selectTargetLanguage,
    visibleEngines, engineResults, errorText, setErrorText, rerunSingleEngine,
    systemTranslationHost, historyWriteRef, useTranslation,
  } = usePanelTranslation(props)
  const sourceShouldCollapse = shouldCollapseSourceText(sourceText)
  const listProps = {
    listStyle: "insetGroup" as const,
    scrollContentBackground: props.showsScrollContentBackground
      ? "visible" as const
      : "hidden" as const,
    ...(props.showsScrollContentBackground ? {} : {
      contentMargins: {
        edges: "top" as const,
        insets: 0,
        placement: "scrollContent" as const,
      },
    }),
    translationHost: systemTranslationHost,
    toolbar: {
      topBarTrailing: (
        <Button title="历史" action={async () => {
          await historyWriteRef.current
          void Navigation.present({ element: <TranslationHistoryView /> })
        }} />
      ),
    },
    ...(props.embedded ? {} : {
      presentationDetents: ["medium", "large"] as PresentationDetent[],
      presentationDragIndicator: "visible" as const,
      presentationContentInteraction: "resizes" as const,
    }),
    ...(props.navigationTitle ? {
      navigationTitle: props.navigationTitle,
      navigationBarTitleDisplayMode: "inline" as const,
    } : {}),
  }

  if (!hasInput && !props.editableSource) {
    return (
      <List {...listProps}>
        <Section>
          <Text foregroundStyle="secondaryLabel">
            当前宿主没有传入可供翻译的文本。
          </Text>
        </Section>
      </List>
    )
  }

  return (
    <List {...listProps}>
      <Section>
        <HStack spacing={6}>
          <LanguageMenu
            title="源语言"
            value={sourceLanguageCode}
            selectedLabel={sourceLanguageCode === AUTO_LANGUAGE.code
              ? pickerLabel(AUTO_LANGUAGE)
              : pickerLabel([AUTO_LANGUAGE, ...LANGUAGE_OPTIONS].find((option) => option.code === sourceLanguageCode) ?? AUTO_LANGUAGE)}
            onChanged={selectSourceLanguage}
            options={[AUTO_LANGUAGE, ...LANGUAGE_OPTIONS]}
          />
          <Image
            systemName="arrow.right"
            font="caption"
            foregroundStyle="tertiaryLabel"
          />
          <LanguageMenu
            title="目标语言"
            value={targetLanguageCode}
            selectedLabel={pickerLabel(LANGUAGE_OPTIONS.find((option) => option.code === targetLanguageCode) ?? LANGUAGE_OPTIONS[0])}
            onChanged={selectTargetLanguage}
            options={LANGUAGE_OPTIONS}
          />
        </HStack>
        {props.editableSource ? (
          <TextField
            title=""
            value={draftSourceText}
            onChanged={(value: string) => {
              setDraftSourceText(value)
              setErrorText("")
            }}
            prompt="输入要翻译的文本"
            axis="vertical"
          />
        ) : (
          <CopyableTextRow
            text={sourceText}
            lineLimit={sourceShouldCollapse && !isSourceExpanded ? 2 : undefined}
            extraMenuButtons={sourceShouldCollapse ? [
              {
                title: isSourceExpanded ? "收起" : "展开",
                systemImage: isSourceExpanded ? "chevron.up" : "chevron.down",
                action: toggleSourceExpanded,
              },
            ] : undefined}
          />
        )}
      </Section>

      {!hasInput && props.editableSource ? (
        <Section>
          <Text foregroundStyle="secondaryLabel">
            输入要翻译的文本后，将按当前已启用的引擎输出结果。
          </Text>
        </Section>
      ) : visibleEngines.length === 0 ? (
        <Section>
          <Text foregroundStyle="secondaryLabel">
            {errorText || "没有启用且可用的翻译引擎。"}
          </Text>
        </Section>
      ) : (
        engineResults.map((result) => (
          <Section
            key={result.engineId}
            header={
              <HStack spacing={8}>
                <EngineIcon
                  kind={visibleEngines.find((item) => item.id === result.engineId)?.kind ?? "ai_api"}
                  mode={visibleEngines.find((item) => item.id === result.engineId)?.config?.compatibilityMode}
                  size={16}
                />
                <Text
                  font="subheadline"
                  foregroundStyle="secondaryLabel"
                >
                  {result.engineName}
                </Text>
              </HStack>
            }
          >
            {result.isTranslating && result.translatedText ? (
              <VStack spacing={10} frame={{ maxWidth: "infinity", alignment: "center" as any }}>
                <CopyableTextRow
                  text={result.translatedText}
                />
                <ProgressView />
              </VStack>
            ) : result.isTranslating ? (
              <VStack spacing={10} frame={{ maxWidth: "infinity", alignment: "center" as any }}>
                <ProgressView />
              </VStack>
            ) : result.translatedText ? (
              <CopyableTextRow
                text={result.translatedText}
                canReplace={props.allowsReplacement}
                onRetranslate={() => rerunSingleEngine(result.engineId)}
                onReplace={() => useTranslation(result.translatedText)}
              />
            ) : (
              <CopyableTextRow
                text=""
                emptyText={result.errorText || errorText || "暂无译文"}
                foregroundStyle={(result.errorText || errorText) ? "systemRed" : "secondaryLabel"}
                onTapWhenEmpty={() => rerunSingleEngine(result.engineId)}
                onRetranslate={() => rerunSingleEngine(result.engineId)}
              />
            )}
          </Section>
        ))
      )}
    </List>
  )
}
