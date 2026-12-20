import {
  Button,
  GroupBox,
  HStack,
  Image,
  LabeledContent,
  Picker,
  ProgressView,
  ScrollView,
  Text,
  Toggle,
  useState,
  VStack,
  VirtualNode,
} from "scripting"
import type { DashboardSettings } from "../models/types"
import { isDashboardLanguagePreference, localize } from "../utils/localization"
import { PROVIDERS_CATALOG } from "../utils/providers_catalog"
import { changeWidgetStyle } from "../utils/widget_progress_style"
import { WidgetPreviewSheet } from "../widgets"
import { WidgetProgressStylePicker } from "../widgets/components/WidgetProgressStylePicker"
import { WidgetGuideSheet } from "./WidgetGuideSheet"
import { ReleaseNotesSheet } from "./ReleaseNotesSheet"
import { MacPageContent } from "./MacPageLayout"

export function MacSettingsView(props: {
  settings: DashboardSettings
  realAccountCount: number
  demoAccountCount: number
  isHomeScreen?: boolean
  tabSwitchMenu?: VirtualNode
  changelogContent?: string
  onUpdateSettings: (next: DashboardSettings) => void
  keychainSyncBusy: boolean
  keychainSyncProgress: { completed: number; total: number; phase: string } | null
  keychainSyncError: string | null
  onSetKeychainSync: (enabled: boolean) => Promise<void>
  onResetDemoAccounts: () => void
  onClearSnapshotCache: () => void
  onOpenChangelog?: () => void
}) {
  const [previewPresented, setPreviewPresented] = useState(false)
  const [guidePresented, setGuidePresented] = useState(false)
  const [changelogPresented, setChangelogPresented] = useState(false)
  const [clearCachePresented, setClearCachePresented] = useState(false)
  const {
    settings,
    realAccountCount,
    demoAccountCount,
    isHomeScreen = false,
    tabSwitchMenu,
    changelogContent,
    onUpdateSettings,
    keychainSyncBusy,
    keychainSyncProgress,
    keychainSyncError,
    onSetKeychainSync,
    onResetDemoAccounts,
    onClearSnapshotCache,
    onOpenChangelog,
  } = props

  const section = (title: string, children: any, footer?: string) => (
    <GroupBox title={title}>
      <VStack alignment="leading" spacing={10} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        {children}
        {footer ? <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={4}>{footer}</Text> : null}
      </VStack>
    </GroupBox>
  )

  return (
    <ScrollView
      navigationTitle={localize("设置")}
      toolbar={{ topBarLeading: isHomeScreen ? tabSwitchMenu : undefined }}
      sheet={[
        { isPresented: previewPresented, onChanged: setPreviewPresented, content: <WidgetPreviewSheet onDismiss={() => setPreviewPresented(false)} /> },
        { isPresented: guidePresented, onChanged: setGuidePresented, content: <WidgetGuideSheet onDismiss={() => setGuidePresented(false)} /> },
        { isPresented: changelogPresented, onChanged: setChangelogPresented, content: <ReleaseNotesSheet content={changelogContent ?? ""} onDismiss={() => setChangelogPresented(false)} /> },
      ]}
      confirmationDialog={{
        title: localize("确认清理本地额度快照缓存？"),
        titleVisibility: "visible",
        isPresented: clearCachePresented,
        onChanged: setClearCachePresented,
        message: <Text>{localize("清理后不会删除钥匙串中的账号凭证，下次刷新将重新从各供应商接口拉取。")}</Text>,
        actions: <Button title={localize("清理快照缓存")} role="destructive" action={() => { setClearCachePresented(false); onClearSnapshotCache() }} />,
      }}
    >
      <MacPageContent>
        {section(localize("偏好"), <VStack alignment="leading" spacing={8}>
          <Picker title={localize("语言")} value={settings.languagePreference} frame={{ maxWidth: "infinity", alignment: "leading" }} onChanged={(value: string) => {
            if (isDashboardLanguagePreference(value)) onUpdateSettings({ ...settings, languagePreference: value })
          }}>
            <Text tag="system">{localize("跟随系统")}</Text><Text tag="zh">中文</Text><Text tag="zh-Hant">繁體中文</Text><Text tag="en">English</Text>
          </Picker>
          <Toggle title={localize("分组显示")} systemImage="square.grid.2x2" value={settings.groupByRouteCategory} frame={{ maxWidth: "infinity", alignment: "leading" }} onChanged={(value) => onUpdateSettings({ ...settings, groupByRouteCategory: value })} />
          <Toggle title={localize("看板动画")} systemImage="chart.bar.xaxis" value={settings.dashboardAnimationsEnabled} frame={{ maxWidth: "infinity", alignment: "leading" }} onChanged={(value) => onUpdateSettings({ ...settings, dashboardAnimationsEnabled: value })} />
          <Toggle title={localize("启动脚本时自动刷新已启用账号")} systemImage="arrow.clockwise" value={settings.autoRefreshOnLaunch} frame={{ maxWidth: "infinity", alignment: "leading" }} onChanged={(value) => onUpdateSettings({ ...settings, autoRefreshOnLaunch: value })} />
          <Toggle title={localize("演示模式 (Demo Mode)")} systemImage="rectangle.on.rectangle" value={settings.isDemoMode} frame={{ maxWidth: "infinity", alignment: "leading" }} onChanged={(value) => onUpdateSettings({ ...settings, isDemoMode: value })} />
          {settings.isDemoMode ? <Button title={localize("恢复默认 9 个代表性演示账号")} systemImage="arrow.counterclockwise" action={onResetDemoAccounts} /> : null}
        </VStack>, localize("演示模式提供覆盖 6 大接入路径的本地样例看板；关闭演示模式即可切换至真实 Keychain 凭证与直连 HTTP 查询。"))}

        {section(localize("钥匙串与同步"), <VStack alignment="leading" spacing={8}>
          <Toggle title={localize("iCloud 钥匙串同步")} systemImage="icloud" value={settings.prefersICloudKeychain} frame={{ maxWidth: "infinity", alignment: "leading" }} disabled={keychainSyncBusy} onChanged={(value) => void onSetKeychainSync(value)} />
          {keychainSyncBusy && keychainSyncProgress ? <VStack alignment="leading" spacing={5}><ProgressView value={keychainSyncProgress.completed} total={keychainSyncProgress.total} progressViewStyle="linear" /><Text font="caption" foregroundStyle="secondaryLabel">{localize(keychainSyncProgress.phase)}</Text></VStack> : null}
          {keychainSyncError ? <VStack alignment="leading" spacing={5}><Text font="caption" foregroundStyle="systemOrange">{localize(keychainSyncError)}</Text><Button title={localize("重试同步")} systemImage="arrow.clockwise" action={() => void onSetKeychainSync(true)} /></VStack> : null}
        </VStack>, localize("开启后会将现有账号的登录凭据转存到 iCloud 钥匙串，并同步以后新增的账号；关闭后会在本机保留可读取的凭据。"))}

        {section(localize("隐私与账号保护"), <VStack alignment="leading" spacing={8}>
          <Toggle title={localize("小组件账号隐私保护")} systemImage="lock.shield" value={settings.widgetPrivacyEnabled ?? true} frame={{ maxWidth: "infinity", alignment: "leading" }} onChanged={(value) => onUpdateSettings({ ...settings, widgetPrivacyEnabled: value })} />
          <Toggle title={localize("主看板账号保护显示")} systemImage="eye.slash" value={settings.protectAccountIdentity} frame={{ maxWidth: "infinity", alignment: "leading" }} onChanged={(value) => onUpdateSettings({ ...settings, protectAccountIdentity: value })} />
        </VStack>, localize("开启小组件账号隐私保护后，当小组件中显示同一供应商的多个账号时，将自动对邮箱、用户名等进行遮罩。"))}

        {section(localize("桌面小组件"), <VStack alignment="leading" spacing={8}>
          <Picker title={localize("小组件刷新间隔")} systemImage="clock" value={String(settings.widgetRefreshIntervalMinutes ?? 30)} frame={{ maxWidth: "infinity", alignment: "leading" }} onChanged={(value: string) => onUpdateSettings({ ...settings, widgetRefreshIntervalMinutes: Number.parseInt(value, 10) || 30 })}>
            <Text tag="5">{localize("5 分钟 (高频推荐)")}</Text><Text tag="15">{localize("15 分钟")}</Text><Text tag="30">{localize("30 分钟 (默认推荐)")}</Text><Text tag="60">{localize("1 小时")}</Text><Text tag="120">{localize("2 小时")}</Text><Text tag="360">{localize("6 小时")}</Text>
          </Picker>
          <WidgetProgressStylePicker value={settings.widgetProgressStyle} onChanged={(choice) => onUpdateSettings(changeWidgetStyle(settings, "global", choice))} />
          <Toggle title={localize("用量标识适配透明模式")} systemImage="rectangle.grid.1x2" value={settings.widgetQuotaAdaptTransparent ?? false} frame={{ maxWidth: "infinity", alignment: "leading" }} onChanged={(value) => onUpdateSettings({ ...settings, widgetQuotaAdaptTransparent: value, widgetConnectionAdaptTransparent: value })} />
          <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}><Button title={localize("小组件使用说明")} systemImage="questionmark.circle" frame={{ maxWidth: "infinity", alignment: "leading" }} action={() => setGuidePresented(true)} /><Button title={localize("小组件预览")} systemImage="rectangle.3.group" frame={{ maxWidth: "infinity", alignment: "leading" }} action={() => setPreviewPresented(true)} /></VStack>
        </VStack>, localize("桌面小组件支持小、中、大、特大四种尺寸。"))}

        {section(localize("客户端直连与钥匙串状态"), <VStack alignment="leading" spacing={4}>
          <LabeledContent title={localize("支持 AI 供应商总数")} value={localize(`${PROVIDERS_CATALOG.length} 家`)} />
          <LabeledContent title={localize("已配置真实账号")} value={localize(`${realAccountCount} 个`)} />
          <LabeledContent title={localize("当前演示账号")} value={localize(`${demoAccountCount} 个`)} />
          <Button title={localize("查看更新说明 (Changelog)")} systemImage="newspaper" action={() => onOpenChangelog ? onOpenChangelog() : setChangelogPresented(true)} />
        </VStack>)}

        {section(localize("缓存维护"), <Button title={localize("清理本地额度快照缓存")} systemImage="trash.slash" role="destructive" action={() => setClearCachePresented(true)} />)}

        {section(localize("开源致谢 · TokenPulse"), <VStack alignment="leading" spacing={8}><HStack spacing={10}><Image systemName="heart.text.square.fill" font="title2" foregroundStyle="systemPink" /><VStack alignment="leading" spacing={2}><Text font="headline">TokenPulse</Text><Text font="caption" foregroundStyle="secondaryLabel">github.com/hqwuzhaoyi/TokenPulse · 46ea63d</Text></VStack></HStack><Button title={localize("查看“TokenPulse”开源仓库")} systemImage="safari" action={async () => { await Safari.present("https://github.com/hqwuzhaoyi/TokenPulse", false) }} /></VStack>)}
        {section(localize("开源致谢 · Antigravity-Manager"), <VStack alignment="leading" spacing={8}><HStack spacing={10}><Image systemName="bolt.shield.fill" font="title2" foregroundStyle="systemIndigo" /><VStack alignment="leading" spacing={2}><Text font="headline">Antigravity-Manager</Text><Text font="caption" foregroundStyle="secondaryLabel">github.com/lbjlaq/Antigravity-Manager · v4.9.8</Text></VStack></HStack><Button title={localize("查看“Antigravity-Manager”开源仓库")} systemImage="safari" action={async () => { await Safari.present("https://github.com/lbjlaq/Antigravity-Manager", false) }} /></VStack>)}
      </MacPageContent>
    </ScrollView>
  )
}
