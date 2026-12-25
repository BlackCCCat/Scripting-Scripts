import { HStack, Image, Menu, Picker, Spacer, Text, VStack, Widget, useState } from "scripting"
import { ScenicCard, SleepPage, SoftCard } from "../components/common"
import { WidgetView, type WidgetSize } from "../components/WidgetView"
import { buildDashboardBundle } from "../data/dashboard"
import {
  SLEEP_GOAL_OPTIONS, WIDGET_STYLE_OPTIONS_SMALL, WIDGET_STYLE_OPTIONS_TREND, saveSleepTrackerSettings,
} from "../data/settings"
import { palette } from "../theme"
import type { SleepTrackerSettings, SleepTrackerSnapshot, WidgetStyle } from "../types"

const sizes = {
  small: { key: "widgetStyleSmall", options: WIDGET_STYLE_OPTIONS_SMALL, height: 164 },
  medium: { key: "widgetStyleMedium", options: WIDGET_STYLE_OPTIONS_TREND, height: 154 },
  large: { key: "widgetStyleLarge", options: WIDGET_STYLE_OPTIONS_TREND, height: 338 },
} as const

export function SettingsTab(props: {
  settings: SleepTrackerSettings
  snapshot: SleepTrackerSnapshot | null
  onChanged: (settings: SleepTrackerSettings) => void
}) {
  const { settings } = props
  const [size, setSize] = useState<WidgetSize>("medium")
  const layout = sizes[size]
  const dashboard = buildDashboardBundle(props.snapshot, settings, 30)

  function update(change: Partial<SleepTrackerSettings>) {
    props.onChanged(saveSleepTrackerSettings({ ...settings, ...change }))
    Widget.reloadAll()
  }

  return (
    <SleepPage title="设置">
      <ScenicCard
        scene="dawn"
        title="每晚睡眠目标"
        symbol="bed.double.fill"
        footer={<Text font={14} fontWeight="medium">用于计算睡眠充能和目标达成情况</Text>}
      >
        <Menu
          buttonStyle="plain"
          accessibilityLabel={"调整每晚睡眠目标，当前 " + settings.sleepGoalMinutes / 60 + " 小时"}
          label={
            <HStack spacing={9} foregroundStyle="white">
              <HStack spacing={6} alignment="firstTextBaseline">
                <Text font={54} fontDesign="rounded" fontWeight="semibold" lineLimit={1} minScaleFactor={0.7}>
                  {settings.sleepGoalMinutes / 60}
                </Text>
                <Text font="headline">小时</Text>
              </HStack>
              <Image systemName="chevron.down" font={12} fontWeight="semibold"
                frame={{ width: 26, height: 26 }} background={{ style: "rgba(255,255,255,0.18)", shape: "circle" }} />
            </HStack>
          }
        >
          <Picker title="每晚睡眠目标" labelsHidden pickerStyle="inline"
            value={settings.sleepGoalMinutes}
            onChanged={(value: number) => update({ sleepGoalMinutes: value })}>
            {SLEEP_GOAL_OPTIONS.map(minutes => (
              <Text key={minutes} tag={minutes}>{minutes / 60} 小时</Text>
            ))}
          </Picker>
        </Menu>
      </ScenicCard>

      <SoftCard>
        <HStack spacing={8}>
          <Image systemName="heart.fill" foregroundStyle="systemPink" />
          <Text font="headline">数据来源</Text>
          <Spacer minLength={1} />
          <Picker title="数据来源" labelsHidden pickerStyle="menu" value={settings.useMockData ? "mock" : "real"}
            onChanged={(value: string) => update({ useMockData: value === "mock" })}>
            <Text tag="real">Apple 健康</Text>
            <Text tag="mock">演示数据</Text>
          </Picker>
        </HStack>
        <Text font="footnote" foregroundStyle="secondaryLabel" frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {settings.useMockData ? "当前显示演示数据，不读取 Apple 健康。" : "读取真实睡眠记录，也可切换为演示数据。"}
        </Text>
      </SoftCard>

      <SoftCard title="桌面小组件" symbol="square.grid.2x2.fill">
        <Picker title="小组件尺寸" labelsHidden pickerStyle="segmented" value={size}
          onChanged={(value: string) => setSize(value as WidgetSize)}>
          <Text tag="small">小号</Text>
          <Text tag="medium">中号</Text>
          <Text tag="large">大号</Text>
        </Picker>
        <VStack padding={10} frame={{ maxWidth: "infinity" }}
          background={{ style: palette.cardSoft, shape: { type: "rect", cornerRadius: 23 } }}>
          <VStack
            frame={size === "small" ? { width: layout.height, height: layout.height } : { height: layout.height }}
            clipShape={{ type: "rect", cornerRadius: 20 }}
            allowsHitTesting={false}
          >
            <WidgetView key={size + settings[layout.key]} preview size={size} displayHeight={layout.height}
              dashboard={dashboard} settings={settings} />
          </VStack>
        </VStack>
        <HStack>
          <Text>显示内容</Text>
          <Spacer />
          <Picker key={size} title="显示内容" labelsHidden pickerStyle="menu" value={settings[layout.key]}
            onChanged={(value: string) => update({ [layout.key]: value as WidgetStyle })}>
            {layout.options.map(option => (
              <Text key={option.key} tag={option.key}>{option.label}</Text>
            ))}
          </Picker>
        </HStack>
      </SoftCard>
    </SleepPage>
  )
}
