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
  Picker,
  Section,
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
import { CloudSyncSection } from "./CloudSync"
import { localCalendarId, matchTaskCalendar, rememberTaskCalendar } from "../utils/calendarBinding"
import { loadTasks } from "../utils/storage"
import type { Task } from "../types"

function CalendarMappings(props: { onChanged: () => Promise<void> }) {
  const [expanded, setExpanded] = useState(false)
  const [tasks, setTasks] = useState<Task[]>([])
  const [calendars, setCalendars] = useState<Calendar[]>([])
  const [message, setMessage] = useState("")

  async function expand(value: boolean) {
    setExpanded(value)
    if (!value) return
    setMessage("正在读取本机日历…")
    try {
      const [list, all] = await Promise.all([loadTasks(), Calendar.forEvents()])
      const writable = all.filter(item => item.isForEvents && item.allowsContentModifications)
      setTasks(list)
      setCalendars(writable)
      setMessage(!list.length ? "暂无任务" : !writable.length ? "没有可写日历，请检查日历权限" : "")
    } catch {
      setMessage("无法读取日历，请检查本机日历权限")
    }
  }

  return (
    <DisclosureGroup label={<Text>本机日历映射</Text>} isExpanded={expanded} onChanged={expand}>
      <Text font="caption" foregroundStyle="secondaryLabel">日历名称或账户不同，可在这里为任务指定本机日历。不会修改其他设备的关联。</Text>
      {message ? <Text foregroundStyle="secondaryLabel">{message}</Text> : tasks.map(task => {
        const match = matchTaskCalendar(task, calendars)
        const local = localCalendarId(task)
        const selected = match && local === match.identifier ? local : ""
        const missing = !match && !!local && local !== task.calendarId
        return (
          <Picker key={task.id} title={task.name} pickerStyle="menu"
            value={missing ? "missing" : selected}
            onChanged={(id: string) => {
              if (id === "missing") return
              rememberTaskCalendar(task, id)
              setTasks([...tasks])
              void props.onChanged()
            }}>
            {missing && <Text tag="missing">本机日历已失效</Text>}
            <Text tag="">{selected || missing ? "恢复自动匹配" : match ? "自动 · " + match.title : "未匹配 · " + task.calendarTitle}</Text>
            {calendars.map(cal => (
              <Text key={cal.identifier} tag={cal.identifier}>{cal.source?.title} · {cal.title}</Text>
            ))}
          </Picker>
        )
      })}
    </DisclosureGroup>
  )
}

export function SettingsView(props: {
  embeddedInNavigation?: boolean
  navigationTransition?: CommonViewProps["navigationTransition"]
  onDone?: () => void
  refreshProgress: () => Promise<void>
}) {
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
        <Form formStyle="grouped" frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
            <Section header={<Text>外观</Text>}>
              <HStack spacing={12}>
                <Text>主题色</Text>
                <Spacer />
                <ColorPicker title="主题色" labelsHidden value={settings.themeColor as any}
                  supportsOpacity={false} onChanged={value => void updateThemeColor(String(value))} />
                <Button title="恢复默认" action={() => void updateThemeColor(DEFAULT_THEME_COLOR)} />
              </HStack>
            </Section>
            <Section header={<Text>笔记</Text>}> 
              <HStack spacing={12}>
                <Text>使用编辑器编辑笔记</Text>
                <Spacer />
                <Toggle title="使用编辑器编辑笔记" labelsHidden toggleStyle="switch"
                  value={settings.useEditorForNotes} onChanged={value => void updateUseEditorForNotes(value)} />
              </HStack>
            </Section>
            <CloudSyncSection refreshProgress={props.refreshProgress} />
            <Section header={<Text>日历账户</Text>}>
              <CalendarMappings onChanged={props.refreshProgress} />
              <HStack>
                <Button title="可用账户" systemImage={sourcesExpanded ? "chevron.down" : "chevron.right"}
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
            </Section>
        </Form>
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

          <CloudSyncSection refreshProgress={props.refreshProgress} />
          <Section header={<Text>日历账户</Text>}>
            <CalendarMappings onChanged={props.refreshProgress} />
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
