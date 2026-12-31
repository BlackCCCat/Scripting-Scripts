import {
  Button, Divider, Form, HStack, Image, Label, Menu, Navigation, NavigationStack,
  ReorderableForEach, Section, Spacer, Text, Toggle, VStack, useEffect, useObservable, useState,
} from "scripting"
import { EngineIcon } from "../components/EngineIcon"
import { TranslationHistoryView } from "../components/TranslationHistoryView"
import {
  AddEngineMenu, HistorySettings, canDeleteEngine, createEngineActions, isEngineEditable,
} from "../components/TranslatorSettingsView"
import type { TranslatorEngineEntry, TranslatorSettings } from "../types"
import { useTranslatorReleaseNotesSheet } from "../utils/release_notes_sheet"
import {
  isEngineAvailable, loadTranslatorSettings, saveTranslatorSettings,
  updateDefaultSourceLanguage, updateDefaultTargetLanguage, updateEngineEnabled,
} from "../utils/translator_settings"
import { LanguagePicker } from "./LanguagePicker"
import type { Shortcut } from "./shortcuts"

function ShortcutRow({ title, action }: { title: string; action: Shortcut }) {
  const parameters = JSON.stringify({ action })
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1200)
    return () => clearTimeout(timer)
  }, [copied])

  async function copyParameters() {
    try {
      await Pasteboard.setString(parameters)
      setCopied(true)
    } catch {
      await Dialog.alert({ title: "复制失败", message: "请检查 Translator 的剪贴板权限。" })
    }
  }

  return (
    <HStack>
      <Text>{title}</Text>
      <Spacer />
      <Button
        buttonStyle="borderless"
        help={copied ? "已复制" : "复制启动参数"}
        action={copyParameters}
      >
        <HStack spacing={6}>
          <Text fontDesign="monospaced">{parameters}</Text>
          <Image systemName={copied ? "checkmark" : "doc.on.doc"} />
        </HStack>
      </Button>
    </HStack>
  )
}

export function MacSettingsView() {
  const [settings, setSettings] = useState(loadTranslatorSettings)
  const dragging = useObservable<TranslatorEngineEntry | null>(null)
  const releaseNotesSheet = useTranslatorReleaseNotesSheet({
    title: "更新内容",
    storageKey: "translator:mac:release-notes:last-seen-hash",
  })

  function persist(next: TranslatorSettings) {
    saveTranslatorSettings(next)
    setSettings(next)
  }

  const actions = createEngineActions(settings, persist)
  const engines = settings.engines.filter(isEngineAvailable)

  function moveEngines(indices: number[], offset: number) {
    const ordered = engines.filter((_, index) => !indices.includes(index))
    ordered.splice(offset, 0, ...indices.map((index) => engines[index]))
    // 拖动索引只针对可见项，不覆盖其他设备或系统版本下才能使用的引擎。
    let next = 0
    persist({ ...settings, engines: settings.engines.map((engine) => engines.includes(engine) ? ordered[next++] : engine) })
  }

  async function openHistory() {
    await Navigation.present({ element: <TranslationHistoryView />, width: 540, height: 500 })
  }

  return (
    <NavigationStack>
      <Form formStyle="grouped" navigationTitle="翻译器设置" sheet={releaseNotesSheet}>
        <Section header={<Text>翻译设置</Text>}>
          <LanguagePicker
            source
            value={settings.defaultSourceLanguageCode}
            onChanged={(code) => persist(updateDefaultSourceLanguage(settings, code))}
          />
          <LanguagePicker
            value={settings.defaultTargetLanguageCode}
            onChanged={(code) => persist(updateDefaultTargetLanguage(settings, code))}
          />
        </Section>

        <Section
          header={<Text>全局快捷键</Text>}
          footer={
            <Text fixedSize={{ horizontal: false, vertical: true }}>
              右键点击脚本卡片，选择「设置全局快捷键」，录制组合键并粘贴对应的启动参数。保存后点「添加快捷键」配置另一组。参数留空则打开设置页。
            </Text>
          }
        >
          <ShortcutRow title="划词翻译" action="translate" />
          <ShortcutRow title="截图翻译" action="ocr" />
        </Section>

        <Section header={<Text>翻译引擎</Text>}>
          <VStack spacing={0}>
            <ReorderableForEach<TranslatorEngineEntry>
              active={dragging}
              data={engines}
              onMove={moveEngines}
              builder={(engine, index) => (
                <VStack spacing={0}>
                  {index > 0 ? <Divider /> : null}
                  <EngineRow
                    engine={engine}
                    actions={actions}
                    toggle={(enabled) => persist(updateEngineEnabled(settings, engine.id, enabled))}
                  />
                </VStack>
              )}
            />
          </VStack>
          <AddEngineMenu
            label={<Label title="添加引擎" systemImage="plus" labelStyle="titleAndIcon" />}
            actions={actions}
          />
        </Section>

        <HistorySettings onOpen={openHistory} />
      </Form>
    </NavigationStack>
  )
}

function EngineRow({ engine, actions, toggle }: {
  engine: TranslatorEngineEntry
  actions: ReturnType<typeof createEngineActions>
  toggle: (enabled: boolean) => void
}) {
  const editable = isEngineEditable(engine)
  const removable = canDeleteEngine(engine)
  return (
    <HStack spacing={10} padding={{ vertical: 8 }} contentShape="rect">
      <Image systemName="line.3.horizontal" foregroundStyle="secondaryLabel" help="拖动排序" />
      <EngineIcon kind={engine.kind} mode={engine.config?.compatibilityMode} size={19} />
      <Text lineLimit={1} truncationMode="tail">{engine.label}</Text>
      <Spacer />
      {editable || removable ? (
        <Menu
          title="管理引擎"
          systemImage="ellipsis.circle"
          labelStyle="iconOnly"
          menuStyle="borderlessButton"
          menuIndicator="hidden"
          fixedSize
        >
          {editable ? (
            <Button title="编辑…" systemImage="pencil" action={() => actions.openEditEngine(engine)} />
          ) : null}
          {removable ? (
            <Button title="删除…" role="destructive" systemImage="trash" action={() => actions.deleteEngine(engine)} />
          ) : null}
        </Menu>
      ) : null}
      <Toggle
        title={engine.label}
        labelsHidden
        toggleStyle="switch"
        value={engine.enabled}
        onChanged={toggle}
      />
    </HStack>
  )
}
