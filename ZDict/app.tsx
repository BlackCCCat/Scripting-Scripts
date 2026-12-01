import {
  Button,
  HStack,
  Image,
  Navigation,
  NavigationStack,
  Script,
  Text,
  TextField,
  VStack,
  useRef,
  useState,
} from "scripting"

import {
  DICTIONARY_RED,
  ResultView,
  glassSurface,
  hapticLight,
  hapticSuccess,
  isChineseQuery,
  logZDictError,
  logZDictEvent,
  lookupZdic,
  normalizeQuery,
  type ZdicResult,
} from "./shared"
import { useZDictReleaseNotesSheet } from "./release_notes_sheet"

function SearchInputPanel(props: {
  value: string
  canQuery: boolean
  loading: boolean
  hasResult: boolean
  hasError: boolean
  onChanged: (value: string) => void
  onClear: () => void
  onQuery: () => void
}) {
  return (
    <VStack
      spacing={6}
      alignment="leading"
      padding={5}
      frame={{ maxWidth: "infinity" }}
      {...glassSurface(24)}
    >
      <HStack spacing={8}>
        <HStack
          spacing={8}
          padding={{ leading: 10 }}
          frame={{ maxWidth: "infinity", minHeight: 44, alignment: "leading" }}
          background={{ style: "tertiarySystemFill", shape: { type: "rect", cornerRadius: 18 } }}
        >
          <Image systemName="magnifyingglass" foregroundStyle="secondaryLabel" />
          <TextField
            title=""
            accessibilityLabel="查询词条"
            value={props.value}
            prompt="输入汉字、词语或成语"
            onChanged={props.onChanged}
            submitLabel="search"
            onSubmit={() => {
              if (!props.canQuery || props.loading) return
              props.onQuery()
            }}
            frame={{ maxWidth: "infinity", minHeight: 44, alignment: "leading" }}
          />
          <Button
            title=""
            accessibilityLabel="清空"
            systemImage="xmark.circle.fill"
            buttonStyle="borderless"
            tint="secondaryLabel"
            frame={{ minWidth: 44, minHeight: 44 }}
            disabled={!props.value && !props.hasResult && !props.hasError}
            action={props.onClear}
          />
        </HStack>
        <Button
          title="查询"
          buttonStyle="borderedProminent"
          buttonBorderShape="capsule"
          controlSize="large"
          tint={DICTIONARY_RED}
          disabled={!props.canQuery || props.loading}
          action={props.onQuery}
        />
      </HStack>
      {!props.canQuery && normalizeQuery(props.value) ? (
        <Text font="caption" foregroundStyle="secondaryLabel" padding={{ horizontal: 10, bottom: 5 }}>
          仅支持查询中文汉字、词语或成语。
        </Text>
      ) : null}
    </VStack>
  )
}

function ZDictScriptView() {
  const [inputText, setInputText] = useState("")
  const queryText = normalizeQuery(inputText)
  const canQuery = isChineseQuery(queryText)
  const [result, setResult] = useState<ZdicResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [errorText, setErrorText] = useState("")
  const requestIdRef = useRef(0)
  const releaseNotesSheet = useZDictReleaseNotesSheet({
    title: "更新内容",
    markdownFile: "changelog.md",
    storageKey: "zdict:release-notes:last-seen-hash",
  })

  async function runLookup(nextQuery = queryText) {
    const normalized = normalizeQuery(nextQuery)
    if (!isChineseQuery(normalized)) {
      logZDictEvent("脚本页拒绝查询", {
        query: normalized,
      })
      setResult(null)
      setErrorText(normalized ? "仅支持查询中文汉字或词语" : "")
      return
    }
    requestIdRef.current += 1
    const requestId = requestIdRef.current
    const startedAt = Date.now()
    logZDictEvent("脚本页提交查询", {
      requestId,
      query: normalized,
    })
    setLoading(true)
    setErrorText("")
    try {
      const nextResult = await lookupZdic(normalized)
      if (requestId !== requestIdRef.current) {
        logZDictEvent("脚本页丢弃过期查询结果", {
          requestId,
          activeRequestId: requestIdRef.current,
          query: normalized,
        })
        return
      }
      setResult(nextResult)
      logZDictEvent("脚本页查询成功", {
        requestId,
        query: normalized,
        elapsedMs: Date.now() - startedAt,
        sectionCount: nextResult.sections.length,
      })
      hapticSuccess()
    } catch (error: any) {
      if (requestId !== requestIdRef.current) {
        logZDictEvent("脚本页丢弃过期查询错误", {
          requestId,
          activeRequestId: requestIdRef.current,
          query: normalized,
        })
        return
      }
      const message = String(error?.message ?? error ?? "查询失败")
      logZDictError("脚本页查询失败", {
        requestId,
        query: normalized,
        elapsedMs: Date.now() - startedAt,
        error: message,
      })
      setResult(null)
      setErrorText(message)
    } finally {
      if (requestId === requestIdRef.current) setLoading(false)
    }
  }

  function queryLinkedText(text: string) {
    const normalized = normalizeQuery(text)
    if (!isChineseQuery(normalized)) return
    logZDictEvent("脚本页点击结果联查", {
      query: normalized,
    })
    setInputText(normalized)
    hapticLight()
    void runLookup(normalized)
  }

  function clearQuery() {
    logZDictEvent("脚本页清空查询")
    hapticLight()
    setInputText("")
    setResult(null)
    setErrorText("")
  }

  function submitQuery() {
    logZDictEvent("脚本页触发查询", {
      query: queryText,
    })
    hapticLight()
    void runLookup(queryText)
  }

  return (
    <VStack
      padding={{ horizontal: 16 }}
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      navigationTitle="汉典"
      navigationBarTitleDisplayMode="inline"
      sheet={releaseNotesSheet}
      safeAreaInset={{
        bottom: {
          spacing: 8,
          content: (
            <VStack padding={{ horizontal: 16, bottom: 6 }}>
              <SearchInputPanel
                value={inputText}
                canQuery={canQuery}
                loading={loading}
                hasResult={Boolean(result)}
                hasError={Boolean(errorText)}
                onChanged={setInputText}
                onClear={clearQuery}
                onQuery={submitQuery}
              />
            </VStack>
          ),
        },
      }}
    >
      <ResultView
        result={result}
        loading={loading}
        errorText={errorText}
        emptyText="请输入中文词条后查询。"
        onQuery={queryLinkedText}
      />
    </VStack>
  )
}

export async function run() {
  try {
    logZDictEvent("打开脚本查询页")
    await Navigation.present({
      element: <NavigationStack><ZDictScriptView /></NavigationStack>,
    })
  } finally {
    logZDictEvent("关闭脚本查询页")
    Script.exit()
  }
}
