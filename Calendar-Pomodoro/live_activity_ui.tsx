// Scripting Live Activity UI 组件：
// - LiveActivity/LiveActivityUI 用于注册与描述灵动岛/锁屏 UI
// - HStack/Text/Image/TimerIntervalLabel 等用于布局与计时展示
import {
  Button,
  HStack,
  Image,
  LiveActivity,
  LiveActivityUI,
  LiveActivityUIExpandedCenter,
  LiveActivityUIExpandedBottom,
  Spacer,
  Text,
  TimerIntervalLabel,
  VStack,
  type AppIntentFactory,
} from "scripting"

// Live Activity 状态类型
import type { TimerActivityState } from "./types"
import { ACTIVITY_NAME } from "./utils/activityControl"
import type { LiveControlAction } from "./utils/liveActivityControls"

type ControlIntents = Record<LiveControlAction, AppIntentFactory<{ runId: string }>>
let activityFactory: (() => LiveActivity<TimerActivityState>) | undefined

export function registerPomodoroLiveActivity(intents: ControlIntents) {
  return activityFactory ??= LiveActivity.register<TimerActivityState>(
    ACTIVITY_NAME,
    state => buildLiveActivityUI(state, intents),
  )
}

function buildLiveActivityUI(state: TimerActivityState, intents: ControlIntents) {
    // 将时间戳转换为 Date，供 TimerIntervalLabel 使用
    const fromDate = new Date(state.from)
    const toDate = new Date(state.to)
    const pauseDate = state.pauseTime ? new Date(state.pauseTime) : undefined
    // 标题过长时裁剪，避免锁屏溢出
    const displayTitle = state.title.length > 12 ? `${state.title.slice(0, 12)}...` : state.title
    // 日历名称可能为空
    const calendarTitle = state.calendarTitle ?? ""
    // 倒计时蓝色，正计时绿色
    const accentColor = state.countsDown ? "systemBlue" : "systemGreen"
    // 图标：倒计时用 restart，正计时用 play
    const iconName = state.countsDown ? "restart" : "play"
    const controls = (
      <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
        <Button
          title={state.paused ? "继续" : "暂停"}
          systemImage={state.paused ? "play.fill" : "pause.fill"}
          intent={(state.paused ? intents.resume : intents.pause)({ runId: state.runId })}
          buttonStyle="bordered"
          tint={accentColor}
          frame={{ maxWidth: "infinity" }}
        />
        <Button title="停止" systemImage="stop.fill" intent={intents.stop({ runId: state.runId })}
          buttonStyle="bordered" tint="systemRed" frame={{ maxWidth: "infinity" }} />
        <Button title="取消" systemImage="xmark" intent={intents.cancel({ runId: state.runId })}
          buttonStyle="bordered" tint="secondaryLabel" frame={{ maxWidth: "infinity" }} />
      </HStack>
    )

    // 默认计时标签（支持暂停）
    const timerNode = (
      <TimerIntervalLabel
        from={fromDate}
        to={toDate}
        pauseTime={pauseDate}
        countsDown={state.countsDown}
        foregroundStyle={accentColor}
      />
    )

    // 紧凑态使用不显示小时，减小宽度
    const compactTimerNode = (
      <TimerIntervalLabel
        from={fromDate}
        to={toDate}
        pauseTime={pauseDate}
        countsDown={state.countsDown}
        showsHours={false}
        foregroundStyle={accentColor}
      />
    )

    // 统一的图标节点
    const iconNode = (
      <Image systemName={iconName} foregroundStyle={accentColor} imageScale="large" />
    )

    // 紧凑态左侧（仅图标）
    const compactLeadingNode = (
      <HStack spacing={0} frame={{ width: 22, alignment: "center" }}>
        {iconNode}
      </HStack>
    )

    // 紧凑态右侧（计时文本），限制宽度避免灵动岛过宽
    const compactTrailingNode = (
      <HStack
        spacing={0}
        frame={{ minWidth: 0, idealWidth: 56, maxWidth: 64, alignment: "trailing" }}
      >
        {compactTimerNode}
      </HStack>
    )

    // 最小化态（只显示图标）
    const minimalNode = (
      <HStack spacing={0} frame={{ width: 22, alignment: "center" }}>
        {iconNode}
      </HStack>
    )

    // 锁屏/顶部横幅内容（单行）
    const lockScreenContent = (
      <VStack spacing={10} padding={{ top: 6, bottom: 8, leading: 12, trailing: 12 }} activityBackgroundTint={{ light: "clear", dark: "clear" }}>
        <HStack spacing={8}>
          {iconNode}
          <Text font="headline" foregroundStyle={accentColor} lineLimit={1}>{displayTitle}</Text>
          {timerNode}
          <Spacer />
          {calendarTitle ? <Text foregroundStyle="secondaryLabel" lineLimit={1}>{calendarTitle}</Text> : null}
        </HStack>
        {controls}
      </VStack>
    )

    // 灵动岛展开态（中间区域）
    const islandExpandedContent = (
      <HStack
        spacing={6}
        frame={{ minWidth: 0, idealWidth: 96, maxWidth: 110, alignment: "center" }}
      >
        {iconNode}
        {timerNode}
      </HStack>
    )

    // Live Activity 各区域的 UI 组合
  return (
    <LiveActivityUI
      content={lockScreenContent}
      compactLeading={compactLeadingNode}
      compactTrailing={compactTrailingNode}
      minimal={minimalNode}
    >
      <LiveActivityUIExpandedCenter>
        {islandExpandedContent}
      </LiveActivityUIExpandedCenter>
      <LiveActivityUIExpandedBottom>
        {controls}
      </LiveActivityUIExpandedBottom>
    </LiveActivityUI>
  )
}
