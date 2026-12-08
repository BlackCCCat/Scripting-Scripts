// Scripting 组件与 API：
// - Form/Section/ColorPicker/Toggle 用于系统原生设置页
// - Navigation 用于关闭页面并把最新设置返回首页
import {
  Button,
  ColorPicker,
  DisclosureGroup,
  Form,
  HStack,
  Navigation,
  NavigationStack,
  Section,
  ScrollView,
  Divider,
  Spacer,
  Text,
  Toggle,
  VStack,
  useEffect,
  useState,
  type CommonViewProps,
} from "scripting"

// 全局设置持久化
import {
  DEFAULT_THEME_COLOR,
  loadSettings,
  saveSettings,
  type AppSettings,
} from "../utils/settings"

export function SettingsView(props: { embeddedInNavigation?: boolean; navigationTransition?: CommonViewProps["navigationTransition"]; onDone?: () => void } = {}) {
  const dismiss = Navigation.useDismiss()
  const [settings, setSettings] = useState<AppSettings>({
    selectedCalendarSourceIds: [],
    themeColor: DEFAULT_THEME_COLOR,
    useEditorForNotes: true,
    linkAppleHealth: true,
  })
  const [sources, setSources] = useState<CalendarSource[]>([])
  const [sourcesExpanded, setSourcesExpanded] = useState(true)

  useEffect(() => {
    void loadInitialSettings()
  }, [])

  async function loadInitialSettings() {
    try {
      const data = await loadSettings()
      const list = Calendar.getSources?.() ?? []
      const availableIds = list.map((src) => src.identifier)
      const savedIds = data.selectedCalendarSourceIds ?? []
      const savedAvailableIds = savedIds.filter((id) => availableIds.includes(id))
      const selectedCalendarSourceIds =
        savedAvailableIds.length > 0
          ? savedAvailableIds
          : availableIds
      const next = {
        ...data,
        selectedCalendarSourceIds,
        themeColor: data.themeColor || DEFAULT_THEME_COLOR,
        useEditorForNotes: data.useEditorForNotes,
        linkAppleHealth: data.linkAppleHealth,
      }
      setSources(list)
      setSettings(next)
      await saveSettings(next)
    } catch {
      setSources([])
    }
  }

  async function persist(next: AppSettings) {
    setSettings(next)
    await saveSettings(next)
  }

  async function toggleSource(sourceId: string, enabled: boolean) {
    const selected = settings.selectedCalendarSourceIds
    if (!enabled && selected.length <= 1 && selected.includes(sourceId)) {
      await Dialog.alert({ message: "至少选择一个日历账户" })
      return
    }
    const selectedCalendarSourceIds = enabled
      ? selected.includes(sourceId)
        ? selected
        : [...selected, sourceId]
      : selected.filter((id) => id !== sourceId)
    HapticFeedback.heavyImpact()
    await persist({ ...settings, selectedCalendarSourceIds })
  }

  async function updateThemeColor(themeColor: string) {
    HapticFeedback.heavyImpact()
    await persist({ ...settings, themeColor })
  }

  async function updateUseEditorForNotes(useEditorForNotes: boolean) {
    HapticFeedback.heavyImpact()
    await persist({ ...settings, useEditorForNotes })
  }

  async function updateLinkAppleHealth(linkAppleHealth: boolean) {
    HapticFeedback.heavyImpact()
    await persist({ ...settings, linkAppleHealth })
  }

  const done = () => props.onDone ? props.onDone() : dismiss(settings)

  if (Device.isMac) {
    const content = (
      <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}>
        <HStack padding={{ horizontal: 18, vertical: 12 }}>
          <Text font="headline">设置</Text>
          <Spacer />
          <Button title="完成" action={done} />
        </HStack>
        <Divider />
        <ScrollView frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}>
          <VStack spacing={18} frame={{ maxWidth: "infinity", alignment: "leading" }} padding={18}>
            <VStack spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <Text font="headline">外观</Text>
              <HStack spacing={12}>
                <Text>主题色</Text>
                <Spacer />
                <ColorPicker title="主题色" labelsHidden value={settings.themeColor as any}
                  supportsOpacity={false} onChanged={value => void updateThemeColor(String(value))} />
                <Button title="恢复默认" action={() => void updateThemeColor(DEFAULT_THEME_COLOR)} />
              </HStack>
            </VStack>
            <Divider />
            <VStack spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <Text font="headline">笔记</Text>
              <HStack spacing={12}>
                <Text>使用编辑器编辑笔记</Text>
                <Spacer />
                <Toggle title="使用编辑器编辑笔记" labelsHidden toggleStyle="switch"
                  value={settings.useEditorForNotes} onChanged={value => void updateUseEditorForNotes(value)} />
              </HStack>
            </VStack>
            <Divider />
            <VStack spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <HStack>
                <Button title="日历账户" systemImage={sourcesExpanded ? "chevron.down" : "chevron.right"}
                  buttonStyle="plain" action={() => setSourcesExpanded(!sourcesExpanded)} />
                <Spacer />
                <Text font="caption" foregroundStyle="secondaryLabel">已选 {settings.selectedCalendarSourceIds.length}/{sources.length}</Text>
              </HStack>
              {sourcesExpanded && (sources.length ? sources.map(src => (
                <HStack key={src.identifier} spacing={12} padding={{ vertical: 4 }}>
                  <Text lineLimit={2}>{src.title}</Text>
                  <Spacer />
                  <Toggle title={src.title} labelsHidden toggleStyle="switch"
                    value={settings.selectedCalendarSourceIds.includes(src.identifier)}
                    onChanged={value => void toggleSource(src.identifier, value)} />
                </HStack>
              )) : <Text foregroundStyle="secondaryLabel">暂无日历账户</Text>)}
            </VStack>
          </VStack>
        </ScrollView>
      </VStack>
    )
    return props.embeddedInNavigation ? content : <NavigationStack>{content}</NavigationStack>
  }

  const content = (
      <VStack
        navigationTransition={props.navigationTransition}
        navigationTitle="设置"
        navigationBarTitleDisplayMode="inline"
        toolbar={{
          topBarTrailing: (
            <Button title="完成" action={done} />
          ),
        }}
      >
        <Form formStyle="grouped">
          <Section header={<Text>外观</Text>}>
            <ColorPicker
              title="主题色"
              value={settings.themeColor as any}
              supportsOpacity={false}
              onChanged={(value) => void updateThemeColor(String(value))}
            />
            <Button
              title="恢复默认主题色"
              action={() => void updateThemeColor(DEFAULT_THEME_COLOR)}
            />
          </Section>

          <Section header={<Text>编辑设置</Text>}>
            <Toggle
              value={settings.useEditorForNotes}
              onChanged={(value: boolean) => void updateUseEditorForNotes(value)}
              toggleStyle="switch"
            >
              <Text>使用编辑器编辑笔记</Text>
            </Toggle>
          </Section>

          <Section header={<Text>Apple Health</Text>}> 
            <Toggle
              value={settings.linkAppleHealth}
              onChanged={(value: boolean) => void updateLinkAppleHealth(value)}
              toggleStyle="switch"
            >
              <Text>关联Apple Health</Text>
            </Toggle>
          </Section>

          <Section header={<Text>日历账户</Text>}>
            <DisclosureGroup
              label={
                <HStack>
                  <Text>可用账户</Text>
                  <Spacer />
                  <Text foregroundStyle="secondaryLabel">
                    已选 {settings.selectedCalendarSourceIds.length}/{sources.length}
                  </Text>
                </HStack>
              }
              isExpanded={sourcesExpanded}
              onChanged={(value: boolean) => {
                HapticFeedback.heavyImpact()
                setSourcesExpanded(value)
              }}
            >
              {sources.length ? (
                sources.map((src) => (
                  <Toggle
                    key={src.identifier}
                    value={settings.selectedCalendarSourceIds.includes(src.identifier)}
                    onChanged={(value: boolean) => void toggleSource(src.identifier, value)}
                    toggleStyle="switch"
                  >
                    <Text>{src.title}</Text>
                  </Toggle>
                ))
              ) : (
                <Text foregroundStyle="secondaryLabel">暂无日历账户</Text>
              )}
            </DisclosureGroup>
          </Section>
        </Form>
      </VStack>
  )
  return props.embeddedInNavigation ? content : <NavigationStack>{content}</NavigationStack>
}
