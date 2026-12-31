import {
  Button, Divider, EmptyView, GeometryReader, HStack, Image, Navigation, ProgressView, ScrollView, Spacer,
  Text, TextField, Toggle, VStack, useEffect, useState,
} from "scripting"
import { EngineIcon } from "../components/EngineIcon"
import { shouldCollapseSourceText, usePanelTranslation } from "../components/TranslationPanel"
import { LanguagePicker } from "./LanguagePicker"
import { PanelTitle, collapseAutofillSelection, createPanelWindow, handleReturn, panelBackground, panelShape, supportsGlass, type PanelWindow } from "./PanelChrome"
import { PanelLogs, PanelSettingsButton } from "./PanelSettingsView"
import { createPanelSession, type PanelSession } from "./panelSession"
import { frontmostPid } from "./copySelection"
import type { Selection } from "./selection"
import { observeSelectionRequests } from "./selectionRequests"
import { captureScreen, type PanelShortcuts } from "./shortcuts"

type PanelInput = Selection & { revision: number; submitted: boolean }

function SourceEditor(props: {
  panelWindow: PanelWindow
  input: PanelInput
  update: (text: string, submitted: boolean) => void
}) {
  const { text = "", submitted, message, secure, revision } = props.input
  const [error, setError] = useState("")
  const [expanded, setExpanded] = useState(false)
  const longSource = shouldCollapseSourceText(text)

  useEffect(() => {
    if (!submitted || !text) return
    const timer = setTimeout(() => collapseAutofillSelection(props.panelWindow, text), 0)
    return () => clearTimeout(timer)
  }, [revision])

  function submit() {
    if (text.trim() && !submitted) props.update(text, true)
  }

  async function paste() {
    try {
      const pasted = await Pasteboard.getString()
      if (!pasted?.trim()) {
        setError("剪贴板中没有可翻译的文字。")
        return
      }
      setError("")
      props.update(pasted, true)
    } catch {
      setError("无法读取剪贴板，请检查 Translator 的剪贴板权限。")
    }
  }

  return (
    <VStack spacing={12} alignment="leading" padding={18}>
      <HStack spacing={10}>
        <Text font="subheadline" foregroundStyle="secondaryLabel">原文</Text>
        <Spacer />
        {longSource ? (
          <Button title={expanded ? "收起" : "展开"} buttonStyle="borderless" action={() => setExpanded(!expanded)} />
        ) : null}
        <CopyButton text={text} />
      </HStack>
      <TextField
        key={revision}
        title="原文"
        labelsHidden
        autofocus={!submitted && !text}
        axis="vertical"
        textFieldStyle="plain"
        prompt="输入或粘贴要翻译的文本"
        font="title3"
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        lineLimit={{ min: 3, max: longSource && expanded ? 16 : 3 }}
        value={text}
        onChanged={(value) => {
          if (value === text) return
          setError("")
          props.update(value, false)
        }}
        onKeyPress={{ key: "return", action: () => handleReturn(props.panelWindow, submit) }}
        onSubmit={submit}
      />
      {error || (!text && message) ? (
        <Text font="callout" foregroundStyle="secondaryLabel">{error || message || ""}</Text>
      ) : null}
      {!submitted ? (
        <HStack>
          {!secure ? <Button title="粘贴并翻译" systemImage="doc.on.clipboard" action={paste} /> : null}
          <Spacer />
          <Button
            title="翻译"
            help="回车翻译，Shift + 回车换行"
            buttonStyle="borderedProminent"
            keyboardShortcut={{ key: "return", modifiers: ["command"] }}
            disabled={!text.trim()}
            action={submit}
          />
        </HStack>
      ) : null}
    </VStack>
  )
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1200)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <Button
      title={copied ? "已复制" : "复制"}
      systemImage={copied ? "checkmark" : "doc.on.doc"}
      hidden={!text.trim()}
      labelStyle="iconOnly"
      buttonStyle="borderless"
      action={async () => {
        try {
          await Pasteboard.setString(text)
          setCopied(true)
        } catch {
          await Dialog.alert({ title: "复制失败", message: "请检查 Translator 的剪贴板权限。" })
        }
      }}
    />
  )
}

type PanelTranslation = ReturnType<typeof usePanelTranslation>

function EngineResults({ panel }: { panel: PanelTranslation }) {
  const results = new Map(panel.engineResults.map(result => [result.engineId, result]))
  return (
    <VStack alignment="leading" spacing={0} padding={{ horizontal: 18 }}>
      {panel.availableEngines.map((engine) => {
        const enabled = engine.enabled
        const result = enabled && panel.hasInput ? results.get(engine.id) : undefined
        return (
          <VStack key={engine.id} alignment="leading" spacing={0}>
            <Divider />
            <HStack spacing={10} padding={{ vertical: 10 }}>
              <EngineIcon kind={engine.kind} mode={engine.config?.compatibilityMode} size={17} />
              <Text font="headline" lineLimit={1} foregroundStyle={enabled ? "label" : "secondaryLabel"}>
                {engine.label}
              </Text>
              <Spacer />
              {result?.isTranslating ? <ProgressView controlSize="small" /> : result ? (
                <Button
                  title="重译"
                  systemImage="arrow.clockwise"
                  labelStyle="iconOnly"
                  buttonStyle="borderless"
                  action={() => panel.rerunSingleEngine(engine.id)}
                />
              ) : null}
              {result?.translatedText && !result.isTranslating ? <CopyButton text={result.translatedText} /> : null}
              <Toggle
                title={engine.label}
                labelsHidden
                toggleStyle="switch"
                controlSize="small"
                value={enabled}
                onChanged={(value) => panel.toggleEngine(engine.id, value)}
              />
            </HStack>
            {result?.translatedText ? (
              <Text textSelection font="title3" lineSpacing={3} padding={{ bottom: 14 }} fixedSize={{ horizontal: false, vertical: true }}>
                {result.translatedText}
              </Text>
            ) : result && !result.isTranslating ? (
              <Text foregroundStyle="systemRed" padding={{ bottom: 14 }}>{result.errorText || panel.errorText || "暂无译文"}</Text>
            ) : null}
          </VStack>
        )
      })}
    </VStack>
  )
}

function SelectionPanel({ sourcePid, session, floating, panelWindow, startedAt, presentingAt, shortcuts, initial }: {
  startedAt: number
  presentingAt: number
  sourcePid?: number
  session: PanelSession
  floating: boolean
  panelWindow: PanelWindow
  shortcuts: PanelShortcuts
  initial?: Selection
}) {
  const dismiss = Navigation.useDismiss()
  const [appearedAt, setAppearedAt] = useState<number | null>(null)
  const [settings, setSettings] = useState(session.settings)
  const [input, setInput] = useState<PanelInput>({ ...initial, revision: 0, submitted: !!initial?.text })
  useEffect(() => {
    if (appearedAt == null) return
    session.log(`浮窗显示（准备 ${presentingAt - startedAt} ms，呈现 ${appearedAt - presentingAt} ms）`, {
      elapsedMs: appearedAt - startedAt, startup: true,
    })
    let active = true
    function accept(selection?: Selection) {
      if (!active) return
      if (!selection?.text && !selection?.message) return
      setInput(previous => ({ ...selection, revision: previous.revision + 1, submitted: !!selection.text }))
    }
    async function refresh(trigger: string, pid?: number) {
      accept(await session.capture(trigger, pid))
    }
    async function screenshot() {
      session.cancel()
      try {
        accept(await captureScreen(shortcuts, panelWindow))
      } catch {
        accept({ message: "无法切换截图窗口，请重新打开翻译浮窗。" })
      }
    }
    if (!initial && !shortcuts.pending) void refresh("启动", sourcePid)
    const stop = observeSelectionRequests(panelWindow, floating, shortcuts, refresh, screenshot)
    return () => {
      active = false
      session.cancel()
      stop()
    }
  }, [appearedAt])
  // 输入草稿只在提交后参与语言检测、网络请求与历史保存。
  const panel = usePanelTranslation({
    inputText: input.submitted ? input.text : "",
    allowsReplacement: false,
    hideTextPreviews: true,
    liveResults: true,
    deferSettings: appearedAt == null,
    onLog: session.log,
  })

  function measure(part: "header" | "content") {
    if (!floating || !panel.settingsReady) return undefined
    return (
      <GeometryReader allowsHitTesting={false}>
        {({ size }) => {
          panelWindow.measure(part, size.height, !input.submitted)
          return <EmptyView />
        }}
      </GeometryReader>
    )
  }

  return (
    <VStack
      spacing={0}
      frame={{
        minWidth: panelWindow.width, maxWidth: panelWindow.width,
        minHeight: panelWindow.minHeight, maxHeight: panelWindow.maxHeight,
      }}
      background={floating ? panelBackground(settings.transparency) : "systemBackground"}
      clipShape={floating ? panelShape : undefined}
      onAppear={() => setAppearedAt(previous => previous ?? Date.now())}
      onKeyPress={{ key: "escape", action: () => {
        dismiss()
        return "handled"
      } }}
      translationHost={panel.systemTranslationHost}
    >
      <VStack spacing={0} overlay={measure("header")}>
        <HStack spacing={10} padding={{ horizontal: 16, vertical: 10 }}>
          <PanelTitle floating={floating} panel={panelWindow} />
          {panel.settingsReady ? (
            <HStack spacing={10}>
              <LanguagePicker compact source value={panel.sourceLanguageCode} onChanged={panel.selectSourceLanguage} />
              <Image systemName="arrow.right" foregroundStyle="secondaryLabel" />
              <LanguagePicker compact value={panel.targetLanguageCode} onChanged={panel.selectTargetLanguage} />
            </HStack>
          ) : <Spacer />}
          <PanelSettingsButton
            settings={settings}
            glass={floating && supportsGlass}
            update={next => {
              if (next.autoClipboard !== session.settings.autoClipboard) session.cancel()
              session.save(next)
              setSettings(next)
            }}
          />
          <Button title="关闭" systemImage="xmark" labelStyle="iconOnly" buttonStyle="borderless" keyboardShortcut="cancelAction" action={() => dismiss()} />
        </HStack>
        <Divider />
      </VStack>
      <ScrollView key={input.revision}>
        <VStack alignment="leading" spacing={0} padding={{ bottom: 8 }} overlay={measure("content")}>
          <SourceEditor
            panelWindow={panelWindow}
            input={input}
            update={(text, submitted) => {
              session.cancel()
              setInput(previous => previous.revision === input.revision ? { ...previous, text, submitted } : previous)
            }}
          />
          {panel.settingsReady ? <EngineResults panel={panel} /> : null}
          {settings.showLogs ? <PanelLogs session={session} /> : null}
        </VStack>
      </ScrollView>
    </VStack>
  )
}

export async function presentSelectionTranslation(
  startedAt: number,
  grants: string[],
  available: { width: number; height: number },
  shortcuts: PanelShortcuts,
  initial?: Selection,
) {
  const floating = grants.includes("objcRuntime")
  // 显示前只记录来源。选区查询与复制探测在面板出现后开始。
  const sourcePid = floating && !initial ? frontmostPid() : undefined
  const session = createPanelSession(grants.includes("cRuntime"), floating)
  const panelWindow = createPanelWindow(available)
  const options = {
    element: <SelectionPanel
      startedAt={startedAt}
      presentingAt={Date.now()}
      sourcePid={sourcePid}
      session={session}
      floating={floating}
      panelWindow={panelWindow}
      shortcuts={shortcuts}
      initial={initial}
    />,
    width: panelWindow.width,
    height: panelWindow.height,
  }
  try {
    if (floating) {
      await Navigation.presentPanel({ ...options, placement: "center", dismissOnClickOutside: false })
    } else {
      // 无权调用 NSWindow 时保留系统标题栏，仍可移动、输入和翻译。
      await Navigation.present(options)
    }
  } finally {
    await Promise.all([session.close(), shortcuts.screenshot])
  }
}
