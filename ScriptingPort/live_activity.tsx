import {
  Button, Circle, HStack, Image, Link, LiveActivity, LiveActivityUI, LiveActivityUIExpandedBottom,
  Rectangle, Script, Spacer, Text, TimerIntervalLabel, VStack, ZStack,
} from "scripting"
import { RestoreLocationIntent } from "./app_intents"

export const activityName = "ScriptingPortLocation"

export interface ActivityState {
  token: string
  icon: string
  place: string
  startedAt: number
  mode: string
  narrowIsland?: boolean
  ended?: boolean
  restoreFailed?: boolean
}

function Elapsed({ startedAt, width }: { startedAt: number; width: number }) {
  return (
    <TimerIntervalLabel from={new Date(startedAt)} to={new Date(startedAt + 24 * 3600_000)}
      countsDown={false} font="caption2" monospacedDigit lineLimit={1} multilineTextAlignment="trailing"
      frame={{ width, alignment: "trailing" }} />
  )
}

function RestoreButton({ state }: { state: ActivityState }) {
  const title = state.ended ? "移除实时活动" : "恢复定位"
  const icon = <ZStack frame={{ width: 44, height: 44 }}>
    <Circle fill={state.ended ? "secondarySystemFill" : "systemRed"} frame={{ width: 32, height: 32 }} />
    <Image systemName={state.ended ? "xmark" : "location.slash.fill"}
      foregroundStyle={state.ended ? "label" : "white"} font="footnote" />
  </ZStack>
  if (Number.parseInt(Device.systemVersion, 10) >= 17) {
    return <Button intent={RestoreLocationIntent({ token: state.token })}
      buttonStyle="plain" accessibilityLabel={title}>{icon}</Button>
  }
  const restore = Script.createRunURLScheme("ScriptingPort", { restoreSimulation: state.token })
  return <Link url={restore} accessibilityLabel={title}>{icon}</Link>
}

function ActivityCard({ state }: { state: ActivityState }) {
  return (
    <VStack alignment="leading" spacing={6}>
      <HStack spacing={8}>
        <ZStack frame={{ width: 32, height: 32 }}>
          <Circle fill="systemBlue" />
          <Image systemName={state.icon} foregroundStyle="white" font="footnote" />
        </ZStack>
        <VStack alignment="leading" spacing={2}>
          <Text font="subheadline" fontWeight="semibold" lineLimit={1}>
            {state.ended ? "模拟已结束" : "位置模拟中"}
          </Text>
          <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>
            {state.restoreFailed ? "恢复失败，轻点按钮重试" : state.place}
          </Text>
        </VStack>
        <Spacer minLength={4} />
        <RestoreButton state={state} />
      </HStack>
      <Rectangle fill="separator" frame={{ height: 0.5 }} />
      <HStack spacing={4}>
        <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>{state.mode}</Text>
        <Spacer minLength={4} />
        {state.ended ? null : <Elapsed startedAt={state.startedAt} width={48} />}
      </HStack>
    </VStack>
  )
}

export const ScriptingPortActivity = LiveActivity.register<ActivityState>(activityName, state => {
  const open = Script.createRunURLScheme("ScriptingPort")
  const icon = (
    <Image systemName={state.ended ? "checkmark" : state.icon} font="caption2" foregroundStyle="systemBlue"
      frame={{ width: state.narrowIsland ? 14 : 18 }} accessibilityLabel={state.ended ? "模拟已结束" : "正在模拟位置"} />
  )
  return (
    <LiveActivityUI
      dynamicIslandContentMargins={state.narrowIsland
        ? { expanded: { horizontal: 18, bottom: 12 }, compactLeading: { all: 0 }, compactTrailing: { all: 0 }, minimal: { all: 0 } }
        : { expanded: { horizontal: 18, bottom: 12 } }}
      content={<VStack padding={{ horizontal: 14, vertical: 10 }} widgetURL={open}
        activityBackgroundTint={{ light: "clear", dark: "clear" }}>
        <ActivityCard state={state} />
      </VStack>}
      compactLeading={<HStack widgetURL={open}>{icon}</HStack>}
      compactTrailing={<HStack widgetURL={open}>
        {state.ended ? null : state.narrowIsland ? <Image systemName="timer" foregroundStyle="secondaryLabel" font="caption2"
          frame={{ width: 13 }} /> : <Elapsed startedAt={state.startedAt} width={42} />}
      </HStack>}
      minimal={<HStack widgetURL={open}>{icon}</HStack>}
    >
      <LiveActivityUIExpandedBottom>
        <VStack padding={{ bottom: 6 }} widgetURL={open}>
          <ActivityCard state={state} />
        </VStack>
      </LiveActivityUIExpandedBottom>
    </LiveActivityUI>
  )
})
