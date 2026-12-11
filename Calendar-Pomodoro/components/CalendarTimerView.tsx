// Scripting 组件与 API：
// - UI 组件（Button/Menu/ScrollView/Text 等）
// - Hooks（useState/useEffect/useMemo/useRef）
// - 系统能力（LiveActivity/Notification/Script）
import {
  Button,
  Capsule,
  Circle,
  Device,
  DragGesture,
  Editor,
  GeometryReader,
  HStack,
  Image,
  Menu,
  Navigation,
  NavigationStack,
  Rectangle,
  ScrollView,
  Spacer,
  Text,
  TextField,
  TimerIntervalLabel,
  VStack,
  ZStack,
  useEffect,
  useColorScheme,
  useMemo,
  useRef,
  useState,
  LiveActivity,
  type LiveActivityState,
  Notification,
  ReorderableForEach,
  Script,
  useObservable,
} from "scripting";

// 业务常量（正计时 Live Activity 展示窗口）
import {
  COUNT_UP_WINDOW_MS,
} from "../constants";
// Live Activity UI 注册器
import { PomodoroLiveActivity } from "../live_activity";
// 类型定义
import type { Task, TimerActivityState } from "../types";
// 本地持久化（任务）
import { loadTasks, saveTasks } from "../utils/storage";
// 本地持久化（计时会话）
import {
  clearSession,
  loadSession,
  saveSession,
  type TimerSession,
  type TimerSessionSegment,
} from "../utils/session";
// 任务总时长缓存：先显示缓存，再异步校准日历数据
import {
  loadTaskDurationsCache,
  saveTaskDurationsCache,
} from "../utils/taskDurations";
// 全局设置：主题色、日历账户筛选等
import {
  DEFAULT_THEME_COLOR,
  loadSettings,
  saveSettings,
  type AppSettings,
} from "../utils/settings";
import {
  ACTIVITY_NAME,
  activityState,
  completedSession,
  saveCompletedSession,
} from "../utils/activityControl";
import {
  clearControlHandlerId,
  controlWithoutMain,
  finishControlSession,
  markControlSaving,
  checkpointControlSegment,
  restoreControlAfterSaveFailure,
  saveControlNote,
  loadControlSnapshot,
  publishControlSession,
  saveControlHandlerId,
  type LiveControlSnapshot,
} from "../utils/liveActivityControls";
// 任务新增/编辑页面
import { TaskEditView } from "./TaskEditView";
// 任务统计页面
import { TaskStatsView, loadCalendarEventsByChunks } from "./TaskStatsView";
import { rememberTaskCalendar, resolveTaskCalendar } from "../utils/calendarBinding";
import { FocusHistoryChart, useFocusHistory } from "./FocusHistoryChart";
// 总体报告页
import { OverallReportView } from "./OverallReportView";
// 设置页
import { SettingsView } from "./SettingsView";
// 更新说明弹窗
import { useReleaseNotesSheet } from "./ReleaseNotesSheet";

// Live Activity 创建器（用于 start/update/end）
const createTimerActivity = PomodoroLiveActivity;

function NoteEditorPage(props: { title: string; content: string }) {
  const dismiss = Navigation.useDismiss();
  const [content, setContent] = useState(props.content);

  return (
    <NavigationStack>
      <VStack
        navigationTitle={props.title}
        navigationBarTitleDisplayMode="inline"
        toolbar={{
          topBarLeading: (
            <Button title="取消" action={() => dismiss(null)} />
          ),
          topBarTrailing: (
            <Button title="保存" action={() => dismiss(content)} />
          ),
        }}
        padding={16}
        spacing={12}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" as any }}
      >
        <TextField
          title=""
          prompt="输入本次计时的笔记"
          value={content}
          onChanged={setContent}
          axis="vertical"
          autofocus
          textFieldStyle="plain"
          frame={{
            minHeight: 360,
            maxWidth: "infinity",
            maxHeight: "infinity",
            alignment: "topLeading" as any,
          }}
        />
      </VStack>
    </NavigationStack>
  );
}

function NoteCodeEditorPage(props: { title: string; content: string; onDone?: (value: string | null) => void }) {
  const dismiss = Navigation.useDismiss();
  const [controller] = useState(
    () =>
      new EditorController({
        content: props.content,
        ext: "md",
        readOnly: false,
      }),
  );

  useEffect(() => {
    return () => {
      controller.dispose();
    };
  }, [controller]);

  if (props.onDone) return (
    <VStack spacing={8} padding={12} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      <HStack>
        <Button title="取消" action={() => props.onDone?.(null)} />
        <Spacer />
        <Text font="headline">{props.title}</Text>
        <Spacer />
        <Button title="保存" action={() => props.onDone?.(String(controller.content ?? ""))} />
      </HStack>
      <Editor controller={controller} scriptName="Calendar Pomodoro Note"
        frame={{ minHeight: 180, maxWidth: "infinity", maxHeight: "infinity" }} />
    </VStack>
  );

  return (
    <NavigationStack presentationDetents={["large"]} presentationDragIndicator="visible">
      <VStack
        navigationTitle={props.title}
        navigationBarTitleDisplayMode="inline"
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        toolbar={{
          topBarLeading: (
            <Button title="取消" role="cancel" action={() => dismiss(null)} />
          ),
          topBarTrailing: (
            <Button title="保存" action={() => dismiss(String(controller.content ?? ""))} />
          ),
        }}
      >
        <Editor
          controller={controller}
          scriptName="Calendar Pomodoro Note"
          showAccessoryView
          searchEnabled
          ignoresSafeArea={{ regions: "container", edges: "bottom" }}
        />
      </VStack>
    </NavigationStack>
  );
}

type TaskDurationMap = Record<string, number>;

function formatCompactDuration(ms: number): string {
  if (ms <= 0) return "0m";
  const totalMinutes = Math.max(1, Math.round(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  if (minutes <= 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

function formatClockTime(date: Date): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function colorWithAlpha(color: string, alpha: number): string {
  const value = color.trim();
  const rgbaMatch = value.match(/^rgba?\(([^)]+)\)$/i);
  if (rgbaMatch?.[1]) {
    const parts = rgbaMatch[1].split(",").map((item) => item.trim());
    if (parts.length >= 3) {
      return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})`;
    }
  }

  const hex = value.replace("#", "");
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    const [r, g, b] = hex.split("").map((item) => parseInt(item + item, 16));
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  return `rgba(252, 124, 93, ${alpha})`;
}

function currentMinuteOfDay(date = new Date()): number {
  return date.getHours() * 60 + date.getMinutes();
}

function floorToTimelineStep(value: number): number {
  return Math.floor(value / TIMELINE_STEP_MINUTES) * TIMELINE_STEP_MINUTES;
}

function playTimelineTickSound() {
  try {
    const anyGlobal = globalThis as any;
    if (typeof anyGlobal.AudioServicesPlaySystemSound === "function") {
      anyGlobal.AudioServicesPlaySystemSound(1104);
    } else if (typeof anyGlobal.SystemSound?.play === "function") {
      anyGlobal.SystemSound.play(1104);
    }
  } catch {
    // 当前 dts 未暴露稳定的系统点击音 API；没有可用实现时静默跳过。
  }
}

let repeatingTimerIdSeed = 0;
const repeatingTimers = new Map<number, ReturnType<typeof setTimeout>>();

function setRepeatingTimer(action: () => void, delay: number): number {
  const nativeSetInterval = (globalThis as any).setInterval;
  if (typeof nativeSetInterval === "function") {
    return nativeSetInterval(action, delay) as number;
  }

  // Scripting 运行时没有稳定暴露 setInterval，这里用 setTimeout 递归模拟可清理的重复定时器。
  const id = ++repeatingTimerIdSeed;
  const tick = () => {
    if (!repeatingTimers.has(id)) return;
    try {
      action();
    } finally {
      if (repeatingTimers.has(id)) {
        repeatingTimers.set(id, setTimeout(tick, delay));
      }
    }
  };

  repeatingTimers.set(id, setTimeout(tick, delay));
  return id;
}

function clearRepeatingTimer(id: number) {
  const timer = repeatingTimers.get(id);
  if (timer != null) {
    clearTimeout(timer);
    repeatingTimers.delete(id);
    return;
  }

  const nativeClearInterval = (globalThis as any).clearInterval;
  if (typeof nativeClearInterval === "function") {
    nativeClearInterval(id);
  }
}

const TIMELINE_STEP_MINUTES = 5;
const TIMELINE_MAX_MINUTES = 24 * 60;
function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function roundToTimelineStep(value: number): number {
  if (value < 0) return Math.round(value);
  return Math.round(value / TIMELINE_STEP_MINUTES) * TIMELINE_STEP_MINUTES;
}

function TaskProgressLine(props: { ratio: number; active: boolean; tint: string }) {
  const ratio = clamp01(props.ratio);
  const tint = props.active ? "systemGreen" : props.tint;
  return (
    <GeometryReader frame={{ height: 16, maxWidth: "infinity" }}>
      {(proxy) => {
        const width = Math.max(1, proxy.size.width);
        const progressWidth = Math.max(2, width * ratio);
        const restWidth = Math.max(0, width - progressWidth);
        const dotX = Math.max(0, Math.min(width - 10, progressWidth - 5));
        return (
          <ZStack alignment="leading" frame={{ width, height: 16 }}>
            <HStack spacing={0} frame={{ width, height: 2 }}>
              <Rectangle fill={tint as any} frame={{ width: progressWidth, height: 2 }} />
              <Rectangle fill="separator" opacity={0.45} frame={{ width: restWidth, height: 2 }} />
            </HStack>
            <Circle fill={tint as any} frame={{ width: 10, height: 10 }} offset={{ x: dotX, y: 0 }} />
          </ZStack>
        );
      }}
    </GeometryReader>
  );
}

function TaskRowCard(props: {
  task: Task;
  duration: number;
  durationLoading: boolean;
  ratio: number;
  active: boolean;
  themeColor: string;
  highlighted?: boolean;
  previewWidth?: number;
  onTap?: () => void;
  contextMenu?: any;
  zoomSource?: { id: string; namespace: NamespaceID };
}) {
  const rowFrame = props.previewWidth
    ? ({ width: props.previewWidth, alignment: "leading" as any })
    : ({ maxWidth: "infinity", alignment: "leading" as any });
  const highlightBackground = colorWithAlpha(props.themeColor, 0.14);
  const highlightShadow = colorWithAlpha(props.themeColor, 0.32);

  return (
    <VStack
      matchedTransitionSource={props.zoomSource}
      spacing={8}
      padding={{ top: 8, bottom: 8, leading: 10, trailing: 10 }}
      frame={rowFrame}
      background={(props.highlighted ? highlightBackground : "rgba(0,0,0,0.001)") as any}
      clipShape={{ type: "rect", cornerRadius: 18 } as any}
      contentShape="rect"
      shadow={
        props.highlighted
          ? ({ color: highlightShadow, radius: 16, x: 0, y: 8 } as any)
          : undefined
      }
      onTapGesture={props.onTap}
      contextMenu={props.contextMenu}
    >
      <HStack spacing={10} frame={{ maxWidth: "infinity" }}>
        <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" as any }}>
          <Text font="title3" fontWeight="bold" lineLimit={1}>
            {props.task.name}
          </Text>
          <Text foregroundStyle="secondaryLabel" lineLimit={1}>
            # {props.task.calendarTitle}
          </Text>
        </VStack>
        <Spacer />
        <Text foregroundStyle={props.themeColor as any} monospacedDigit>
          {props.durationLoading && props.duration <= 0 ? "统计中" : formatCompactDuration(props.duration)}
        </Text>
      </HStack>
      <TaskProgressLine ratio={props.ratio} active={props.active} tint={props.themeColor} />
    </VStack>
  );
}

const TIMELINE_STEP_WIDTH = 18;
const TIMELINE_MINUTE_WIDTH = TIMELINE_STEP_WIDTH / TIMELINE_STEP_MINUTES;

function TimeAxis(props: {
  value: number;
  targetLabel: string;
  durationLabel: string;
  currentMinute: number;
  tint: string;
  disabled: boolean;
  minValue: number;
  maxValue: number;
  onChanged: (value: number) => void;
}) {
  const dragStartRef = useRef(props.value);
  const draggingRef = useRef(false);
  const clampedValue = Math.max(props.minValue, Math.min(props.maxValue, props.value));
  const visibleSteps = 18;
  const maxSteps = Math.ceil(props.maxValue / TIMELINE_STEP_MINUTES);
  const centerShift = -(clampedValue / TIMELINE_STEP_MINUTES) * TIMELINE_STEP_WIDTH;
  const futureMarks = Array.from({ length: maxSteps + visibleSteps + 1 }, (_, index) => index);

  function valueFromDrag(translationX: number): number {
    const rawNext = dragStartRef.current - translationX / TIMELINE_MINUTE_WIDTH;
    const next = roundToTimelineStep(rawNext);
    return Math.max(props.minValue, Math.min(props.maxValue, next));
  }

  const dragGesture = DragGesture({ minDistance: 1, coordinateSpace: "local" })
    .onChanged((details: any) => {
      if (props.disabled) return;
      if (!draggingRef.current) {
        draggingRef.current = true;
        dragStartRef.current = clampedValue;
      }
      props.onChanged(valueFromDrag(Number(details.translation?.width ?? 0)));
    })
    .onEnded((details: any) => {
      if (props.disabled) return;
      const next = valueFromDrag(Number(details.translation?.width ?? 0));
      draggingRef.current = false;
      dragStartRef.current = next;
      props.onChanged(next);
    });

  return (
    <VStack
      spacing={4}
      frame={{ height: 62, maxWidth: "infinity" }}
      background="rgba(0,0,0,0.001)"
      clipped
      gesture={dragGesture}
    >
      <Text foregroundStyle="secondaryLabel" monospacedDigit>
        {props.targetLabel}
      </Text>

      <ZStack frame={{ height: 18, maxWidth: "infinity" }} clipped allowsHitTesting={false}>
        <GeometryReader frame={{ height: 18, maxWidth: "infinity" }}>
          {(proxy) => {
            const width = Math.max(1, proxy.size.width);
            const centerX = width / 2;
            const axisY = 9;
            // 以时间轴自身为准：当前时间点左侧是已过去时间，右侧是未来时间。
            // 目标点固定在卡片中央，拖动时移动的是时间轴视窗，所以当前时间点会在视窗中平移。
            const rawCurrentTimeX = centerX + centerShift;
            const currentTimeX = Math.max(0, Math.min(width, rawCurrentTimeX));
            return (
              <ZStack frame={{ width, height: 18 }}>
                {currentTimeX > 0.5 ? (
                  <Rectangle
                    fill={props.tint as any}
                    opacity={0.65}
                    frame={{ width: currentTimeX, height: 2 }}
                    position={{ x: currentTimeX / 2, y: axisY }}
                  />
                ) : null}
                {futureMarks.map((index) => {
                  const x = rawCurrentTimeX + index * TIMELINE_STEP_WIDTH;
                  if (x < currentTimeX - 0.5 || x > width + 0.5) {
                    return null;
                  }
                  const absoluteMinute =
                    props.currentMinute + index * TIMELINE_STEP_MINUTES;
                  const isHourMark = absoluteMinute % 60 === 0;
                  const isQuarterMark = absoluteMinute % 15 === 0;
                  const dotSize = isHourMark ? 6 : isQuarterMark ? 4 : 3;
                  return (
                    <Circle
                      key={index}
                      fill={isHourMark ? "secondaryLabel" : "separator"}
                      opacity={isHourMark ? 0.9 : isQuarterMark ? 0.82 : 0.95}
                      frame={{ width: dotSize, height: dotSize }}
                      position={{ x, y: axisY }}
                    />
                  );
                })}
              </ZStack>
            );
          }}
        </GeometryReader>
        <Circle
          fill={props.tint as any}
          frame={{ width: 13, height: 13 }}
        />
      </ZStack>

      <Text foregroundStyle="secondaryLabel" monospacedDigit>
        {props.durationLabel}
      </Text>
    </VStack>
  );
}

function FocusActionButton(props: {
  title: string;
  systemImage: string;
  tint: string;
  disabled?: boolean;
  action: () => void;
}) {
  const useGlass = Number.parseInt(Device.systemVersion, 10) >= 26;
  return (
    <Button
      buttonStyle="plain"
      disabled={props.disabled}
      action={props.action}
      frame={{ width: 84, height: 100 }}
      contentShape="rect"
    >
      <VStack spacing={9} frame={{ width: 84, height: 100, alignment: "center" }}>
        <ZStack
          frame={{ width: 64, height: 64 }}
          glassEffect={useGlass ? "circle" : undefined}
          background={useGlass ? undefined : { style: "secondarySystemBackground", shape: "circle" }}
        >
          <Image systemName={props.systemImage} foregroundStyle={props.tint as any} imageScale="large" />
        </ZStack>
        <Text font="subheadline" foregroundStyle="secondaryLabel">{props.title}</Text>
      </VStack>
    </Button>
  );
}

function FocusStopButton(props: {
  tint: string;
  disabled?: boolean;
  action: () => void;
}) {
  const useGlass = Number.parseInt(Device.systemVersion, 10) >= 26;
  return (
    <Button
      buttonStyle={Device.isMac ? "plain" : useGlass ? "glassProminent" : "borderedProminent"}
      disabled={props.disabled}
      action={props.action}
      tint={props.tint as any}
      frame={{ maxWidth: "infinity", minHeight: 62 }}
    >
      <HStack
        spacing={10}
        frame={{ maxWidth: "infinity", minHeight: 62, alignment: "center" }}
        background={Device.isMac ? { style: props.tint as any, shape: "capsule" } : "rgba(0,0,0,0.001)"}
        foregroundStyle={Device.isMac ? "white" : undefined}
        contentShape={Device.isMac ? "capsule" : "rect"}
      >
        <Image systemName="stop.fill" imageScale="large" />
        <Text font="headline" fontWeight="bold">
          停止并保存
        </Text>
      </HStack>
    </Button>
  );
}

function FocusProgressLine(props: {
  elapsedMs: number;
  countdownTotalMs: number;
  tint: string;
}) {
  const hourMs = 60 * 60 * 1000;
  const countsDown = props.countdownTotalMs > 0;
  const elapsed = Math.max(0, props.elapsedMs);
  const progress = countsDown
    ? Math.min(1, elapsed / props.countdownTotalMs)
    : (elapsed % hourMs) / hourMs;

  const leftLabel = countsDown
    ? `已进行 ${formatCompactDuration(Math.min(elapsed, props.countdownTotalMs))}`
    : `本小时 ${Math.floor((elapsed % hourMs) / 60000)} / 60 分钟`;
  const rightLabel = countsDown
    ? `计划 ${formatCompactDuration(props.countdownTotalMs)}`
    : `已完成 ${Math.floor(elapsed / hourMs)} 小时`;

  return (
    <VStack spacing={10} frame={{ maxWidth: "infinity" }}>
      <GeometryReader frame={{ height: 12, maxWidth: "infinity" }}>
        {proxy => {
          const width = Math.max(12, proxy.size.width);
          const filledWidth = width * progress;
          return (
            <ZStack frame={{ width, height: 12 }}>
              <Capsule fill="separator" frame={{ width, height: 3 }} position={{ x: width / 2, y: 6 }} />
              {filledWidth > 0 ? (
                <Capsule fill={props.tint as any} frame={{ width: filledWidth, height: 3 }} position={{ x: filledWidth / 2, y: 6 }} />
              ) : null}
              <Circle
                fill={props.tint as any}
                frame={{ width: 10, height: 10 }}
                position={{ x: Math.max(5, Math.min(width - 5, filledWidth)), y: 6 }}
              />
            </ZStack>
          );
        }}
      </GeometryReader>
      <HStack frame={{ maxWidth: "infinity" }}>
        <Text font="caption" foregroundStyle="secondaryLabel" monospacedDigit>{leftLabel}</Text>
        <Spacer />
        <Text font="caption" foregroundStyle="secondaryLabel" monospacedDigit>{rightLabel}</Text>
      </HStack>
    </VStack>
  );
}

function FocusMilestones(props: { elapsedMs: number; tint: string; paused: boolean }) {
  const completed = Math.floor(Math.max(0, props.elapsedMs) / (25 * 60 * 1000));
  const previousCount = useRef(completed);
  const [pulsing, setPulsing] = useState(false);

  useEffect(() => {
    if (completed <= previousCount.current || props.paused) {
      previousCount.current = completed;
      setPulsing(false);
      return;
    }
    previousCount.current = completed;
    setPulsing(true);
    const timer = setTimeout(() => setPulsing(false), 650);
    return () => clearTimeout(timer);
  }, [completed, props.paused]);

  return (
    <VStack spacing={10} frame={{ maxWidth: "infinity" }}>
      <HStack spacing={18} frame={{ maxWidth: "infinity", alignment: "center" }}>
        {[0, 1, 2, 3].map((index) => {
          const lit = index < completed;
          const newest = index === Math.min(completed, 4) - 1;
          return (
            <Circle
              key={index}
              fill={lit ? (props.tint as any) : "separator"}
              frame={{ width: 11, height: 11 }}
              scaleEffect={pulsing && newest ? 1.4 : 1}
              shadow={pulsing && newest ? { color: colorWithAlpha(props.tint, 0.55) as any, radius: 12 } : undefined}
              animation={{ animation: Animation.spring({ duration: 0.55, bounce: 0.15 }), value: pulsing && newest }}
            />
          );
        })}
      </HStack>
      <Text font="caption" foregroundStyle="secondaryLabel" monospacedDigit>
        {completed > 0 ? `已完成 ${completed} 个 25 分钟里程碑` : "每专注 25 分钟点亮一格"}
      </Text>
    </VStack>
  );
}

function FocusNotePreview(props: {
  content: string;
  tint: string;
  compact: boolean;
  minHeight: number;
  disabled: boolean;
  onEdit: () => void;
}) {
  const note = useMemo(() => props.content.trim().slice(0, 480), [props.content]);
  return (
    <Button
      buttonStyle="plain"
      disabled={props.disabled}
      action={props.onEdit}
      frame={{ maxWidth: "infinity" }}
      contentShape="rect"
    >
      <VStack
        spacing={7}
        padding={{ top: props.compact ? 4 : 8, bottom: props.compact ? 4 : 8 }}
        frame={{ maxWidth: "infinity", minHeight: props.minHeight, alignment: "topLeading" }}
        background="rgba(0,0,0,0.001)"
        contentShape="rect"
      >
        <HStack spacing={7} frame={{ maxWidth: "infinity" }}>
          <Image systemName="note.text" foregroundStyle={props.tint as any} />
          <Text font="caption" fontWeight="semibold" foregroundStyle="secondaryLabel">本次笔记</Text>
          <Spacer />
          <Image systemName="chevron.right" foregroundStyle="secondaryLabel" />
        </HStack>
        {note ? (
          <Text
            attributedString={note}
            font="subheadline"
            lineLimit={props.compact ? 1 : 2}
            multilineTextAlignment="leading"
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          />
        ) : (
          <Text font="subheadline" foregroundStyle="secondaryLabel">轻点添加本次笔记</Text>
        )}
      </VStack>
    </Button>
  );
}

function FocusTimerPage(props: {
  task: Task;
  history: ReturnType<typeof useFocusHistory>;
  noteDraft: string;
  timerFrom: Date;
  timerTo: Date;
  timerPauseTime?: Date;
  timerCountsDown: boolean;
  elapsedMs: number;
  countdownTotalMs: number;
  themeColor: string;
  modeText: string;
  statusText: string;
  paused: boolean;
  saving: boolean;
  embeddedInNavigation?: boolean;
  navigationTransition?: { type: "zoom"; sourceID: string; namespace: NamespaceID };
  onHome: () => void;
  onCancel: () => void;
  onPause: () => void;
  onStop: () => void;
  onNote: () => void;
}) {
  const colorScheme = useColorScheme();
  const [entered, setEntered] = useState(Device.isMac);
  const modeTint = props.timerCountsDown ? "systemBlue" : props.themeColor;
  const badgeTint = props.timerCountsDown ? "#0A84FF" : props.themeColor;
  const glowOpacity = entered ? (props.paused ? 0.42 : 1) : 0;
  const shortScreen = Device.isMac || Device.screen.height < 820;
  const compactLayout = props.embeddedInNavigation || shortScreen;
  const noteMinHeight = props.embeddedInNavigation ? 84 : shortScreen ? 108 : 136;

  useEffect(() => {
    if (Device.isMac) return;
    const timer = setTimeout(() => setEntered(true), 40);
    return () => clearTimeout(timer);
  }, []);

  const content = (
    <ZStack
      ignoresSafeArea={{ regions: "keyboard", edges: "bottom" }}
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      navigationTransition={props.navigationTransition}
      navigationTitle="专注中"
      navigationBarTitleDisplayMode="inline"
      toolbar={{
        topBarTrailing: props.embeddedInNavigation ? undefined : (
          <Button title="" systemImage="house" action={props.onHome} />
        ),
      }}
    >
        <Rectangle fill="systemBackground" ignoresSafeArea allowsHitTesting={false} />
        <Circle
          fill={colorWithAlpha(props.themeColor, colorScheme === "dark" ? 0.34 : 0.18) as any}
          frame={{ width: 270, height: 270 }}
          blur={70}
          opacity={glowOpacity}
          allowsHitTesting={false}
          animation={{ animation: Animation.easeOut(0.55), value: glowOpacity }}
        />
        <VStack
          spacing={0}
          padding={{ bottom: compactLayout ? 14 : 26, leading: 22, trailing: 22 }}
          frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "top" }}
        >
          {/* 只用原生滚动容器隔离正文的高度分配，不开放滚动。 */}
          <ScrollView
            scrollDisabled={!Device.isMac}
            scrollIndicator="hidden"
            defaultScrollAnchor="top"
            frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          >
            <VStack
              spacing={0}
              padding={{ top: compactLayout ? 10 : 20 }}
              frame={{ maxWidth: "infinity" }}
            >
              <VStack
                spacing={9}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
                opacity={entered ? 1 : 0}
                offset={{ x: 0, y: entered ? 0 : 12 }}
                animation={{ animation: Animation.easeOut(0.42).delay(0.05), value: entered }}
              >
                <Text font="title2" fontWeight="bold" lineLimit={2}>{props.task.name}</Text>
                <HStack spacing={5} frame={{ maxWidth: "infinity" }}>
                  <Image systemName="calendar" foregroundStyle="secondaryLabel" />
                  <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1}>
                    {props.task.calendarTitle}
                  </Text>
                  <Spacer />
                  <Text
                    font="caption"
                    fontWeight="semibold"
                    foregroundStyle={modeTint as any}
                    padding={{ horizontal: 11, vertical: 6 }}
                    background={colorWithAlpha(badgeTint, colorScheme === "dark" ? 0.22 : 0.12) as any}
                    clipShape="capsule"
                  >
                    {props.modeText} · {props.statusText}
                  </Text>
                </HStack>
              </VStack>

              <VStack
                spacing={compactLayout ? 12 : 18}
                padding={{ top: compactLayout ? 16 : 24, bottom: compactLayout ? 16 : 24 }}
                frame={{ maxWidth: "infinity" }}
                opacity={entered ? 1 : 0}
                scaleEffect={entered ? 1 : 0.96}
                animation={{ animation: Animation.easeOut(0.5).delay(0.12), value: entered }}
              >
                <TimerIntervalLabel
                  from={props.timerFrom}
                  to={props.timerTo}
                  pauseTime={props.timerPauseTime}
                  countsDown={props.timerCountsDown}
                  font={Device.isMac ? 52 : Math.min(64, Math.max(48, (Device.screen.width - 44) / 5.6))}
                  monospacedDigit
                  fontWeight="heavy"
                  foregroundStyle={modeTint as any}
                />
                <FocusProgressLine
                  elapsedMs={props.elapsedMs}
                  countdownTotalMs={props.countdownTotalMs}
                  tint={modeTint}
                />
                <FocusNotePreview
                  content={props.noteDraft}
                  tint={props.themeColor}
                  compact={shortScreen}
                  minHeight={noteMinHeight}
                  disabled={props.saving}
                  onEdit={props.onNote}
                />
                <FocusMilestones elapsedMs={props.elapsedMs} tint={props.themeColor} paused={props.paused} />
                <FocusHistoryChart history={props.history} tint={props.themeColor} compact={shortScreen} />
              </VStack>
            </VStack>
          </ScrollView>
          <VStack
            spacing={16}
            frame={{ maxWidth: "infinity" }}
            layoutPriority={1}
            opacity={entered ? 1 : 0}
            offset={{ x: 0, y: entered ? 0 : 14 }}
            animation={{ animation: Animation.easeOut(0.42).delay(0.22), value: entered }}
          >
            <FocusStopButton tint={props.themeColor} disabled={props.saving} action={props.onStop} />
            <HStack spacing={8} frame={{ maxWidth: "infinity", alignment: "center" }}>
              <FocusActionButton title="取消" systemImage="xmark" tint="secondaryLabel" disabled={props.saving} action={props.onCancel} />
              <FocusActionButton
                title={props.paused ? "继续" : "暂停"}
                systemImage={props.paused ? "play.fill" : "pause.fill"}
                tint={props.themeColor}
                disabled={props.saving}
                action={props.onPause}
              />
              <FocusActionButton title="笔记" systemImage="square.and.pencil" tint="systemBlue" disabled={props.saving} action={props.onNote} />
            </HStack>
          </VStack>
        </VStack>
    </ZStack>
  );

  if (props.embeddedInNavigation) return content;
  return <NavigationStack>{content}</NavigationStack>;
}

function OverallReportSheet(props: { tasks: Task[] }) {
  const dismiss = Navigation.useDismiss();
  return <OverallReportView tasks={props.tasks} onExit={() => dismiss()} />;
}

type HomeRoute =
  | { kind: "report" | "settings" | "add" }
  | { kind: "edit" | "stats"; task: Task };

export function CalendarTimerView(props: { homeScreenMode?: boolean; zoomNamespace?: NamespaceID } = {}) {
  const releaseNotesSheet = useReleaseNotesSheet({
    markdownFile: "changelog.md",
    title: "更新说明",
  });
  // 任务列表与当前选中任务
  const [tasks, setTasks] = useState<Task[]>([]);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [homeRoute, setHomeRoute] = useState<HomeRoute | null>(null);
  const homeZoomNamespace = props.homeScreenMode && Number.parseInt(Device.systemVersion, 10) >= 18
    ? props.zoomNamespace : undefined;
  const homeZoom = (sourceID: string) => homeZoomNamespace
    ? { type: "zoom" as const, sourceID, namespace: homeZoomNamespace }
    : undefined;
  const [currentTimelineMinutes, setCurrentTimelineMinutes] = useState(() =>
    floorToTimelineStep(currentMinuteOfDay()),
  );
  // 时间轴保存的是“距离当前时间的偏移分钟”，0 表示从现在开始正计时。
  const [focusMinutes, setFocusMinutes] = useState(0);
  const [timelineTouched, setTimelineTouched] = useState(false);
  const [showFocusPage, setShowFocusPage] = useState(false);
  const [restoringAtLaunch, setRestoringAtLaunch] = useState(Device.isMac);
  const [macNoteMode, setMacNoteMode] = useState<"code" | "plain" | null>(null);
  const [macPlainNote, setMacPlainNote] = useState("");
  const [focusModeText, setFocusModeText] = useState("正计时");
  const [taskDurations, setTaskDurations] = useState<TaskDurationMap>({});
  const [taskDurationsLoading, setTaskDurationsLoading] = useState(false);
  const [themeColor, setThemeColor] = useState(DEFAULT_THEME_COLOR);
  const [, setUiTick] = useState(Date.now());
  const activeReorderTask = useObservable<Task | null>(null);
  const [runtimeCountdownSeconds, setRuntimeCountdownSeconds] = useState<
    number | null
  >(null);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  // 会话开始时间（用于最终写入日历）
  const [sessionStartAt, setSessionStartAt] = useState<Date | null>(null);
  // 当前连续计时片段的起点（暂停后会重置）
  const [segmentStartAt, setSegmentStartAt] = useState<Date | null>(null);
  // 累积已计时毫秒数（暂停前的总和）
  const [accumulatedMs, setAccumulatedMs] = useState(0);
  // 计时显示用的累计毫秒
  const [elapsedMs, setElapsedMs] = useState(0);
  // 已完成的有效计时分段（暂停会切分）
  const [completedSegments, setCompletedSegments] = useState<
    TimerSessionSegment[]
  >([]);
  // 运行/暂停/保存状态
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [saving, setSaving] = useState(false);
  // 笔记草稿
  const [noteDraft, setNoteDraft] = useState("");
  // 当前环境是否支持脚本最小化。这里同步判断，避免首帧后再插入按钮导致导航栏抖动。
  const supportsMinimization =
    typeof Script.supportsMinimization === "function" &&
    Script.supportsMinimization();
  // 定时器与 Live Activity 的引用
  const timerIdRef = useRef<number | null>(null);
  const activityRef = useRef<LiveActivity<TimerActivityState> | null>(null);
  const activityStartRef = useRef<Promise<boolean> | null>(null);
  const activityReadyRef = useRef(false);
  const activityListenerRef = useRef<
    ((state: LiveActivityState) => void) | null
  >(null);
  const activeTaskRef = useRef<Task | null>(null);
  const sessionStartAtRef = useRef<Date | null>(null);
  const segmentStartAtRef = useRef<Date | null>(null);
  const accumulatedMsRef = useRef(0);
  const runningRef = useRef(false);
  const pausedRef = useRef(false);
  const runtimeCountdownSecondsRef = useRef<number | null>(null);
  const lastTimelineFeedbackRef = useRef<number | null>(null);
  const completedSegmentsRef = useRef<TimerSessionSegment[]>([]);
  const staleRefreshAtRef = useRef(0);
  const stoppingRef = useRef(false);
  const noteDraftRef = useRef("");
  const noteSaveTimerRef = useRef<number | null>(null);
  const tasksLoadedRef = useRef(false);
  const restoreDoneRef = useRef(false);
  const controlSyncRef = useRef<() => Promise<void>>(async () => {});
  const lastControlUpdateRef = useRef(0);
  const backgroundSyncRef = useRef(Promise.resolve());
  const backgroundWantedRef = useRef(false);
  useEffect(() => {
    if (Script.env !== "index" && Script.env !== "home_screen") return;
    let id: string | null = null;
    try {
      id = ScriptSession.register(async message => {
        const request = message as { action?: string; runId?: string } | null;
        if (!request || !["pause", "resume", "stop", "cancel"].includes(request.action ?? "") || typeof request.runId !== "string") {
          return { ok: false, message: "无效的实时活动操作" };
        }
        try {
          console.log(`[Calendar Pomodoro][Control] ${request.action}:received`, request.runId);
          await controlWithoutMain(request.action as "pause" | "resume" | "stop" | "cancel", request.runId);
          await controlSyncRef.current();
          console.log(`[Calendar Pomodoro][Control] ${request.action}:complete`, request.runId);
          return { ok: true, message: null };
        } catch (error: any) {
          return { ok: false, message: String(error?.message ?? error) };
        }
      });
      saveControlHandlerId(id);
      console.log("[Calendar Pomodoro][Control] handler ready", Script.env);
    } catch (error) {
      if (id) ScriptSession.unregister(id);
      id = null;
      console.warn("实时活动控制通道不可用", error);
    }
    const poll = setRepeatingTimer(() => { void controlSyncRef.current(); }, 1000);
    return () => {
      clearRepeatingTimer(poll);
      if (id) {
        ScriptSession.unregister(id);
        clearControlHandlerId(id);
      }
    };
  }, []);
  useEffect(() => {
    // 首次进入：加载任务
    void refreshTasks().finally(() => {
      if (!tasksLoadedRef.current) setRestoringAtLaunch(false);
    });
    void refreshSettings();
  }, []);
  useEffect(() => {
    // 首页进入时刷新“当前时间”所在的时间轴位置；用户未手动滚动前，目标点始终跟随当前时间。
    const refreshNow = () => {
      const next = floorToTimelineStep(currentMinuteOfDay());
      setCurrentTimelineMinutes(next);
      if (!timelineTouched && !runningRef.current && !pausedRef.current) {
        setFocusMinutes(0);
      }
    };
    refreshNow();
    const id = setRepeatingTimer(refreshNow, 30000);
    return () => clearRepeatingTimer(id);
  }, [timelineTouched]);

  useEffect(() => {
    // 保留独立的 UI 刷新信号；显示时间由渲染时的 Date.now() 计算。
    if (!running && !paused && !showFocusPage) return;
    const update = () => setUiTick(Date.now());
    update();
    const id = setRepeatingTimer(update, 1000);
    return () => clearRepeatingTimer(id);
  }, [running, paused, showFocusPage]);

  useEffect(() => {
    // 任务加载完成后尝试恢复计时会话
    if (!tasksLoadedRef.current) return;
    if (restoreDoneRef.current) return;
    restoreDoneRef.current = true;
    void restoreSessionIfNeeded().finally(() => setRestoringAtLaunch(false));
  }, [tasks]);

  // 根据 activeTaskId 取出当前任务
  const activeTask = useMemo(() => {
    if (!activeTaskId) return null;
    return tasks.find((t) => t.id === activeTaskId) ?? null;
  }, [tasks, activeTaskId]);
  const focusHistory = useFocusHistory(activeTask);

  useEffect(() => {
    // 将关键状态同步到 ref，供 Live Activity 回调使用
    activeTaskRef.current = activeTask;
    sessionStartAtRef.current = sessionStartAt;
    segmentStartAtRef.current = segmentStartAt;
    accumulatedMsRef.current = accumulatedMs;
    runningRef.current = running;
    pausedRef.current = paused;
    completedSegmentsRef.current = completedSegments;
    runtimeCountdownSecondsRef.current = runtimeCountdownSeconds;
  }, [
    activeTask,
    sessionStartAt,
    segmentStartAt,
    accumulatedMs,
    running,
    paused,
    completedSegments,
    runtimeCountdownSeconds,
  ]);

  const selectedTask = useMemo(() => {
    if ((running || paused) && activeTask) return activeTask;
    if (selectedTaskId) {
      const found = tasks.find((t) => t.id === selectedTaskId);
      if (found) return found;
    }
    return activeTask ?? tasks[0] ?? null;
  }, [activeTask, paused, running, selectedTaskId, tasks]);

  // 当前任务的计时模式
  const effectiveCountdownSeconds =
    runtimeCountdownSeconds ??
    (activeTask?.useCountdown ? (activeTask.countdownSeconds ?? 0) : 0);
  const isCountdown = effectiveCountdownSeconds > 0;
  const countdownTotalMs = isCountdown
    ? effectiveCountdownSeconds * 1000
    : 0;
  const focusTimerNowMs = Date.now();
  const focusLiveElapsedMs =
    running && segmentStartAt
      ? accumulatedMs + Math.max(0, focusTimerNowMs - segmentStartAt.getTime())
      : elapsedMs;
  const focusTimerDisplayMs = isCountdown
    ? Math.max(0, countdownTotalMs - focusLiveElapsedMs)
    : focusLiveElapsedMs;
  const focusTimerFrom = isCountdown
    ? new Date(focusTimerNowMs)
    : new Date(focusTimerNowMs - focusTimerDisplayMs);
  const focusTimerTo = isCountdown
    ? new Date(focusTimerNowMs + focusTimerDisplayMs)
    : new Date(focusTimerFrom.getTime() + COUNT_UP_WINDOW_MS);
  const focusTimerPauseTime =
    paused || !running ? new Date(focusTimerNowMs) : undefined;

  useEffect(() => {
    // 切换任务时同步笔记草稿
    if (!activeTask) {
      setNoteDraft("");
      return;
    }
    const nextNote = activeTask.noteDraft ?? "";
    noteDraftRef.current = nextNote;
    setNoteDraft(nextNote);
  }, [activeTaskId, tasks]);

  useEffect(() => {
    // 笔记自动保存（防抖）
    if (!activeTask) return;
    if (noteDraft === (activeTask.noteDraft ?? "")) return;
    if (noteSaveTimerRef.current != null)
      clearTimeout(noteSaveTimerRef.current);
    noteSaveTimerRef.current = setTimeout(() => {
      setTasks((prev) => {
        const next = prev.map((t) =>
          t.id === activeTask.id ? { ...t, noteDraft } : t,
        );
        void saveTasks(next);
        return next;
      });
    }, 300);
    return () => {
      if (noteSaveTimerRef.current != null)
        clearTimeout(noteSaveTimerRef.current);
    };
  }, [noteDraft, activeTask]);

  useEffect(() => {
    // 暂停和保存过程中仍保留会话，直到操作真正完成才释放后台保活。
    backgroundWantedRef.current = running || paused || sessionStartAt !== null;
    backgroundSyncRef.current = backgroundSyncRef.current.then(async () => {
      try {
        if (backgroundWantedRef.current) await BackgroundKeeper.keepAlive();
        else await BackgroundKeeper.stopKeepAlive();
      } catch (error) {
        console.warn("后台保活状态切换失败", error);
      }
    });
  }, [running, paused, sessionStartAt]);

  useEffect(() => {
    // 计时器刷新逻辑：真实计时 + 整秒对齐刷新
    if (!running || !segmentStartAt) {
      clearTimer();
      return;
    }

    let cancelled = false;

    const tick = () => {
      if (cancelled || !segmentStartAt) return;
      // 用真实经过时间计算，避免累积误差
      const ms = accumulatedMs + (Date.now() - segmentStartAt.getTime());
      setElapsedMs(ms);
      // 倒计时到期自动结束
      if (isCountdown && countdownTotalMs > 0 && ms >= countdownTotalMs) {
        void stopTimer({ auto: true });
        return;
      }
      // 对齐到下一秒边界
      const nowMs = Date.now();
      const remainder = nowMs % 1000;
      const delay = remainder === 0 ? 1000 : 1000 - remainder;
      timerIdRef.current = setTimeout(tick, delay);
    };

    tick();

    return () => {
      cancelled = true;
      clearTimer();
    };
  }, [
    running,
    segmentStartAt,
    accumulatedMs,
    isCountdown,
    countdownTotalMs,
    activeTaskId,
  ]);

  function clearTimer() {
    // 清除当前定时器
    if (timerIdRef.current != null) {
      clearTimeout(timerIdRef.current);
      timerIdRef.current = null;
    }
  }

  function sessionCountdownSecondsForTask(task: Task | null): number | undefined {
    const seconds =
      runtimeCountdownSecondsRef.current ??
      (task?.useCountdown ? (task.countdownSeconds ?? 0) : 0);
    return seconds > 0 ? seconds : undefined;
  }

  function buildCurrentSessionSnapshot(now = new Date()): TimerSession | null {
    // 将当前内存中的计时状态整理成可持久化的会话快照
    const task = activeTaskRef.current;
    const sessionStart = sessionStartAtRef.current;
    if (!task || !sessionStart) return null;

    const isRunning = runningRef.current;
    const segmentStart = segmentStartAtRef.current;
    const segmentElapsed =
      isRunning && segmentStart ? now.getTime() - segmentStart.getTime() : 0;

    return {
      taskId: task.id,
      sessionStartAt: sessionStart.getTime(),
      // 运行中时将当前片段推进到 now，避免恢复后重复累加这一段
      segmentStartAt: isRunning ? now.getTime() : undefined,
      accumulatedMs: accumulatedMsRef.current + Math.max(0, segmentElapsed),
      segments: completedSegmentsRef.current,
      running: isRunning,
      paused: pausedRef.current,
      countdownSeconds: sessionCountdownSecondsForTask(task),
      activityId: activityRef.current?.activityId,
    };
  }

  useEffect(() => {
    // 最小化前后补一次状态同步，避免 UI 收起/恢复后会话与灵动岛漂移
    const removeMinimize = Script.onMinimize(() => {
      void (async () => {
        await controlSyncRef.current();
        const task = activeTaskRef.current;
        const snapshot = buildCurrentSessionSnapshot();
        if (snapshot) {
          if (!await persistSessionState(snapshot)) return;
        }
        if (!task || !snapshot) return;
        await updateLiveActivity(
          task,
          new Date(),
          snapshot.accumulatedMs,
          snapshot.paused ? new Date() : undefined,
        );
      })();
    });

    const removeResume = Script.onResume((details) => {
      void (async () => {
        if (!details?.resumeFromMinimized) return;
        await controlSyncRef.current();

        const task = activeTaskRef.current;
        const snapshot = buildCurrentSessionSnapshot();
        if (task && snapshot) {
          if (!await persistSessionState(snapshot)) return;
          await updateLiveActivity(
            task,
            new Date(),
            snapshot.accumulatedMs,
            snapshot.paused ? new Date() : undefined,
          );
          return;
        }

        if (tasksLoadedRef.current) {
          await restoreSessionIfNeeded();
        }
      })();
    });

    return () => {
      removeMinimize?.();
      removeResume?.();
    };
  }, []);

  function appendCompletedSegment(
    base: TimerSessionSegment[],
    startAtMs: number | undefined,
    endAtMs: number,
  ): TimerSessionSegment[] {
    if (!startAtMs) return base;
    if (endAtMs <= startAtMs) return base;
    return [...base, { startAt: startAtMs, endAt: endAtMs }];
  }

  async function persistSessionState(next: TimerSession | null, allowTransition = false): Promise<boolean> {
    try {
      if (!next) {
        await clearSession();
        return true;
      }
      const task = activeTaskRef.current;
      if (task && task.id === next.taskId) {
        if (!publishControlSession(task, next, noteDraftRef.current, allowTransition)) return false;
        lastControlUpdateRef.current = loadControlSnapshot()?.updatedAt ?? 0;
      }
      await saveSession(next);
      return true;
    } catch (error) {
      console.warn("计时会话保存失败", error);
      return false;
    }
  }

  async function refreshTasks(options?: { waitForDurations?: boolean }) {
    // 读取已保存的任务列表
    try {
      const list = await loadTasks();
      const savedTaskId = await loadSettings()
        .then((settings) => settings.selectedTaskId)
        .catch(() => undefined);
      const cachedDurations = await loadTaskDurationsCache();
      const visibleDurations: TaskDurationMap = {};
      for (const task of list) {
        visibleDurations[task.id] = cachedDurations[task.id] ?? 0;
      }
      setTasks(list);
      setSelectedTaskId((current) => {
        const preferred = current && list.some((task) => task.id === current) ? current : savedTaskId;
        return list.find((task) => task.id === preferred)?.id ?? list[0]?.id ?? null;
      });
      setTaskDurations(visibleDurations);
      tasksLoadedRef.current = true;
      const durationRefresh = refreshTaskDurations(list, visibleDurations);
      if (options?.waitForDurations) {
        await durationRefresh;
      } else {
        void durationRefresh;
      }
    } catch (e: any) {
      await Dialog.alert({ message: String(e?.message ?? e) });
    }
  }

  async function selectTask(taskId: string) {
    setSelectedTaskId(taskId);
    try {
      const settings = await loadSettings();
      await saveSettings({ ...settings, selectedTaskId: taskId });
    } catch (error) {
      console.warn("[Calendar Pomodoro] failed to save selected task", error);
    }
  }

  async function refreshTaskDurations(list: Task[], initial?: TaskDurationMap) {
    if (!list.length) {
      setTaskDurations({});
      setTaskDurationsLoading(false);
      void saveTaskDurationsCache({});
      return;
    }

    setTaskDurationsLoading(true);
    console.log("[Calendar Pomodoro] duration refresh start", JSON.stringify(list.map((task) => ({ id: task.id, name: task.name, calendarId: task.calendarId }))));
    const totals: TaskDurationMap = { ...(initial ?? taskDurations) };
    for (const task of list) {
      totals[task.id] = totals[task.id] ?? 0;
    }

    for (const task of list) {
      try {
        const events = await loadCalendarEventsByChunks(task);
        totals[task.id] = events.reduce((sum, event) => {
          const startMs = event.startDate?.getTime?.() ?? 0;
          const endMs = event.endDate?.getTime?.() ?? 0;
          return sum + Math.max(0, endMs - startMs);
        }, 0);
        console.log("[Calendar Pomodoro] duration loaded", task.name, events.length, totals[task.id]);
        setTaskDurations({ ...totals });
      } catch (e) {
        console.warn("[Calendar Pomodoro] failed to load task duration", task.name, e);
      }
    }
    setTaskDurationsLoading(false);
    const nextCache: TaskDurationMap = {};
    for (const task of list) {
      nextCache[task.id] = totals[task.id] ?? 0;
    }
    void saveTaskDurationsCache(nextCache);
  }

  function addTaskDurationToCache(
    taskId: string,
    durationMs: number,
  ): TaskDurationMap | null {
    if (durationMs <= 0) return null;
    const next = {
      ...taskDurations,
      [taskId]: (taskDurations[taskId] ?? 0) + durationMs,
    };
    setTaskDurations(next);
    void saveTaskDurationsCache(next);
    return next;
  }

  async function restoreSessionIfNeeded() {
    try {
      const savedSession = await loadSession();
      const control = loadControlSnapshot();
      if (control && (control.phase === "stopped" || control.phase === "cancelled") &&
          savedSession?.sessionStartAt === Number(control.runId)) {
        await syncControlSnapshot(control);
        if (control.session.activityId) {
          await controlWithoutMain(control.phase === "stopped" ? "stop" : "cancel", control.runId);
        }
        return;
      }
      const session = control && (control.phase === "running" || control.phase === "paused") &&
        (!savedSession || savedSession.sessionStartAt === Number(control.runId))
        ? control.session : savedSession;
      if (control?.runId === String(session?.sessionStartAt)) lastControlUpdateRef.current = control.updatedAt;
      const activities = Device.isMac ? [] : await collectLiveActivities();

      // 没有进行中的会话时，清理掉残留的 Live Activity，避免“幽灵计时”
      if (!session || (!session.running && !session.paused)) {
        await endActivities(activities, null);
        await clearSession();
        setCompletedSegments([]);
        return;
      }

      const task = tasks.find((t) => t.id === session.taskId);
      if (!task) {
        await clearSession();
        await endActivities(activities, null);
        setCompletedSegments([]);
        return;
      }

      const now = new Date();
      const sessionStart = new Date(session.sessionStartAt);
      sessionStartAtRef.current = sessionStart;
      activeTaskRef.current = task;
      noteDraftRef.current = control?.runId === String(session.sessionStartAt) ? control.note : (task.noteDraft ?? "");
      setNoteDraft(noteDraftRef.current);
      const segmentStart = session.segmentStartAt
        ? new Date(session.segmentStartAt)
        : null;
      const elapsed =
        session.running && segmentStart
          ? session.accumulatedMs + (now.getTime() - segmentStart.getTime())
          : session.accumulatedMs;

      setActiveTaskId(task.id);
      setSessionStartAt(sessionStart);
      setAccumulatedMs(session.accumulatedMs);
      setElapsedMs(elapsed);
      setCompletedSegments(session.segments ?? []);
      setRunning(session.running);
      setPaused(session.paused);
      setSegmentStartAt(session.running ? segmentStart : null);
      const restoredCountdownSeconds =
        session.countdownSeconds ??
        (task.useCountdown ? (task.countdownSeconds ?? 0) : 0);
      setRuntimeCountdownSeconds(
        restoredCountdownSeconds > 0 ? restoredCountdownSeconds : null,
      );
      runtimeCountdownSecondsRef.current =
        restoredCountdownSeconds > 0 ? restoredCountdownSeconds : null;
      setFocusModeText(restoredCountdownSeconds > 0 ? "倒计时" : "正计时");
      setSelectedTaskId(task.id);
      setShowFocusPage(true);

      // 保留当前会话对应的 Live Activity，其他残留的全部结束
      let keepActivity: LiveActivity<TimerActivityState> | null = null;
      let keepId = session.activityId;
      if (!keepId && activities.length) {
        keepId = activities[0]?.id;
        await saveSession({ ...session, activityId: keepId });
      }

      for (const item of activities) {
        if (keepId && item.id === keepId) {
          keepActivity = item.activity;
        } else {
          await endActivities([item], task);
        }
      }

      if (keepActivity) {
        activityRef.current = keepActivity;
        const state = await keepActivity.getActivityState();
        if (state !== "dismissed" && state !== "ended") {
          activityReadyRef.current = true;
          await updateLiveActivity(
            task,
            now,
            elapsed,
            session.paused ? now : undefined,
          );
          await persistSessionState({ ...session, activityId: activityRef.current?.activityId ?? keepId });
          return;
        }
        activityRef.current = null;
        activityReadyRef.current = false;
      }

      if (session.running || session.paused) {
        const activityId = await startLiveActivity(task, now, elapsed);
        await persistSessionState({ ...session, activityId: activityId ?? undefined });
      }
    } catch {
      // ignore restore errors
    }
  }

  async function collectLiveActivities(): Promise<
    Array<{ id: string; activity: LiveActivity<TimerActivityState> }>
  > {
    try {
      const ids = await LiveActivity.getAllActivitiesIds();
      const list: Array<{
        id: string;
        activity: LiveActivity<TimerActivityState>;
      }> = [];
      for (const id of ids) {
        const activity = await LiveActivity.from<TimerActivityState>(
          id,
          ACTIVITY_NAME,
        );
        if (activity) list.push({ id, activity });
      }
      return list;
    } catch {
      return [];
    }
  }

  function buildFallbackActivityState(now: Date): TimerActivityState {
    return {
      runId: "ended",
      title: "已结束",
      calendarTitle: "",
      from: now.getTime(),
      to: now.getTime() + 1000,
      countsDown: false,
    };
  }

  async function endActivities(
    items: Array<{ id: string; activity: LiveActivity<TimerActivityState> }>,
    task: Task | null,
  ) {
    if (!items.length) return;
    const now = new Date();
    const state = task
      ? buildActivityState(task, now, 0)
      : buildFallbackActivityState(now);
    await Promise.all(
      items.map(async ({ activity }) => {
        try {
          await activity.end(state, { dismissTimeInterval: 0 });
        } catch {
          // ignore
        }
      }),
    );
  }

  async function persistTasks(next: Task[]) {
    // 保存任务，失败时回滚到磁盘内容
    setTasks(next);
    try {
      await saveTasks(next);
      return true;
    } catch (e: any) {
      await Dialog.alert({ message: String(e?.message ?? e) });
      await refreshTasks();
      return false;
    }
  }

  async function addTask() {
    if (Device.isMac || props.homeScreenMode) {
      setHomeRoute({ kind: "add" });
      return;
    }
    // 进入新增任务页
    const task = await Navigation.present<Task>({
      element: <TaskEditView title="添加任务" />,
    });
    if (task) await saveNewTask(task);
  }

  async function saveNewTask(task: Task): Promise<boolean> {
    if (tasks.some((t) => t.name === task.name)) {
      await Dialog.alert({ message: "任务名称已存在" });
      return false;
    }
    if (!await persistTasks([...tasks, task])) return false;
    rememberTaskCalendar(task);
    return true;
  }

  async function editTask(task: Task) {
    // 计时中不允许编辑当前任务
    if ((running || paused) && activeTaskId === task.id) {
      await Dialog.alert({ message: "请先结束当前任务再编辑" });
      return;
    }
    if (Device.isMac || props.homeScreenMode) {
      setHomeRoute({ kind: "edit", task });
      return;
    }
    // 进入编辑任务页
    const updated = await Navigation.present<Task>({
      element: <TaskEditView title="编辑任务" initial={task} />,
    });
    if (updated) await saveEditedTask(task, updated);
  }

  async function saveEditedTask(task: Task, updated: Task): Promise<boolean> {
    if (tasks.some((t) => t.id !== task.id && t.name === updated.name)) {
      await Dialog.alert({ message: "任务名称已存在" });
      return false;
    }
    const next = tasks.map((t) => (t.id === task.id ? updated : t));
    if (!await persistTasks(next)) return false;
    rememberTaskCalendar(updated);
    void refreshTaskDurations(next);
    return true;
  }

  async function openTaskStats(task: Task) {
    // 点击任务行时进入统计页；这里不改变当前计时状态。
    if (Device.isMac || props.homeScreenMode) {
      setHomeRoute({ kind: "stats", task });
      return;
    }
    await Navigation.present({
      element: <TaskStatsView task={task} />,
    });
  }

  async function removeTask(task: Task) {
    // 计时中不允许删除当前任务
    if ((running || paused) && activeTaskId === task.id) {
      await Dialog.alert({ message: "请先结束当前任务" });
      return;
    }
    const ok = await Dialog.confirm({ message: `删除任务“${task.name}”？` });
    if (!ok) return;
    const next = tasks.filter((t) => t.id !== task.id);
    await persistTasks(next);
    if (activeTaskId === task.id) setActiveTaskId(null);
  }

  function moveTasks(indices: number[], newOffset: number) {
    // 按 Scripting 文档的 onMove 语义：先取出被拖动项，再插入目标位置。
    const movingItems = indices
      .map((index) => tasks[index])
      .filter((item): item is Task => Boolean(item));
    if (!movingItems.length) return;
    const next = tasks.filter((_, index) => !indices.includes(index));
    next.splice(newOffset, 0, ...movingItems);
    void persistTasks(next);
  }

  async function resolveCalendar(task: Task): Promise<Calendar | null> {
    // 根据任务保存的日历 ID 找到可写日历
    try {
      const found = await resolveTaskCalendar(task);
      if (!found) {
        await Dialog.alert({
          message: `无法开始计时：本机找不到任务绑定的日历「${task.calendarTitle}」。请在任务编辑页检查关联日历。`,
        });
        return null;
      }
      if (!found.isForEvents) {
        await Dialog.alert({ message: "所选日历不支持事件" });
        return null;
      }
      if (!found.allowsContentModifications) {
        await Dialog.alert({ message: "所选日历不可写" });
        return null;
      }
      return found;
    } catch (e: any) {
      await Dialog.alert({ message: String(e?.message ?? e) });
      return null;
    }
  }

  async function clearNotifications() {
    // 清空本脚本的所有待发送通知
    try {
      await Notification.removeAllPendingsOfCurrentScript();
    } catch {
      // ignore
    }
  }

  async function scheduleNotifications(task: Task) {
    // 根据任务设置安排重复通知
    try {
      if (!task.useNotification) return;
      const minutes = task.notificationIntervalMinutes ?? 0;
      if (minutes <= 0) return;
      const Trigger = (globalThis as any).TimeIntervalNotificationTrigger;
      if (!Trigger) {
        await Dialog.alert({ message: "当前系统不支持通知触发器。" });
        return;
      }
      // 设置重复触发器（按分钟间隔）
      const trigger = new Trigger({
        timeInterval: minutes * 60,
        repeats: true,
      });
      await clearNotifications();
      const scheduled = await Notification.schedule({
        title: task.name,
        body: "计时提醒",
        threadIdentifier: "calendar-pomodoro",
        interruptionLevel: "active",
        trigger,
      });
      if (!scheduled) {
        await Dialog.alert({ message: "通知未能安排，请检查系统通知权限。" });
        return;
      }
      // 再次检查是否真的进入待发送队列
      const pendings = await Notification.getAllPendingsOfCurrentScript();
      if (!pendings || pendings.length === 0) {
        await Dialog.alert({
          message: "通知未生效，请在系统设置中允许该应用通知。",
        });
      }
    } catch {
      // ignore notification errors to avoid blocking Live Activity
    }
  }

  function buildActivityState(
    task: Task,
    now: Date,
    elapsed: number,
    pausedAt?: Date,
  ): TimerActivityState {
    const session: TimerSession = {
      taskId: task.id,
      sessionStartAt: sessionStartAtRef.current?.getTime() ?? now.getTime() - elapsed,
      accumulatedMs: elapsed,
      running: false,
      paused: Boolean(pausedAt),
      countdownSeconds: sessionCountdownSecondsForTask(task),
    };
    return activityState(task, session, now.getTime());
  }

  async function ensureLiveActivity(
    createNew = false,
  ): Promise<LiveActivity<TimerActivityState> | null> {
    // 检查系统是否允许 Live Activity
    try {
      const enabled = await LiveActivity.areActivitiesEnabled();
      if (!enabled) return null;
    } catch {
      return null;
    }
    // 需要新实例时重新创建
    if (createNew || !activityRef.current) {
      if (activityRef.current && activityListenerRef.current) {
        activityRef.current.removeUpdateListener(activityListenerRef.current);
      }
      activityRef.current = createTimerActivity();
      activityReadyRef.current = false;
      activityListenerRef.current = (state) => {
        if (state === "stale") {
          const nowTs = Date.now();
          if (nowTs - staleRefreshAtRef.current < 5000) return;
          staleRefreshAtRef.current = nowTs;
          const task = activeTaskRef.current;
          const sessionStart = sessionStartAtRef.current;
          if (task && sessionStart) {
            const now = new Date();
            const segmentStart = segmentStartAtRef.current;
            const segmentElapsed =
              runningRef.current && segmentStart
                ? now.getTime() - segmentStart.getTime()
                : 0;
            const elapsed =
              accumulatedMsRef.current + Math.max(0, segmentElapsed);
            void updateLiveActivity(
              task,
              now,
              elapsed,
              pausedRef.current ? now : undefined,
            );
          }
        }
        if (state === "dismissed" || state === "ended") {
          activityRef.current = null;
          activityReadyRef.current = false;
        }
      };
      activityRef.current.addUpdateListener(activityListenerRef.current);
    }
    return activityRef.current;
  }

  async function startLiveActivity(
    task: Task,
    now: Date,
    elapsed: number,
  ): Promise<string | null> {
    if (Device.isMac) return null;
    // 启动 Live Activity
    const activity = await ensureLiveActivity(true);
    if (!activity) return null;
    if (activityStartRef.current) {
      const ok = await activityStartRef.current;
      if (!ok) return null;
      activityReadyRef.current = true;
      return activity.activityId ?? null;
    }
    const startPromise = activity.start(
      buildActivityState(task, now, elapsed),
      {
        relevanceScore: 1,
        // 适当延长 staleDate，避免出现加载占位
        staleDate: now.getTime() + 1000 * 60 * 60 * 24,
      },
    );
    activityStartRef.current = startPromise;
    const ok = await startPromise;
    activityStartRef.current = null;
    if (!ok) {
      activityRef.current = null;
      activityReadyRef.current = false;
      return null;
    }
    activityReadyRef.current = true;
    return activity.activityId ?? null;
  }

  async function updateLiveActivity(
    task: Task,
    now: Date,
    elapsed: number,
    pausedAt?: Date,
  ) {
    // 更新 Live Activity 状态（暂停/继续/计时）
    const activity = await ensureLiveActivity();
    if (!activity) return;
    if (!activityReadyRef.current) {
      if (activityStartRef.current) {
        const ok = await activityStartRef.current;
        if (!ok) return;
        activityReadyRef.current = true;
      } else {
        return;
      }
    }
    if (!activity.started) return;
    const ok = await activity.update(
      buildActivityState(task, now, elapsed, pausedAt),
      {
        staleDate: now.getTime() + 1000 * 60 * 60 * 24,
      },
    );
    if (!ok) {
      activityRef.current = null;
      activityReadyRef.current = false;
      const activityId = await startLiveActivity(task, now, elapsed);
      if (activityId && sessionStartAt) {
        await persistSessionState({
          taskId: task.id,
          sessionStartAt: sessionStartAt.getTime(),
          segmentStartAt:
            running && segmentStartAt ? segmentStartAt.getTime() : undefined,
          accumulatedMs,
          segments: completedSegmentsRef.current,
          running,
          paused,
          countdownSeconds: sessionCountdownSecondsForTask(task),
          activityId,
        });
      }
    }
  }

  async function endLiveActivity(task: Task, now: Date, elapsed: number) {
    // 结束 Live Activity
    const activity = activityRef.current;
    if (!activity) return;
    if (!activityReadyRef.current) {
      if (activityStartRef.current) {
        const ok = await activityStartRef.current;
        if (!ok) return;
        activityReadyRef.current = true;
      } else {
        return;
      }
    }
    if (!activity.started) return;
    try {
      await activity.end(buildActivityState(task, now, elapsed), {
        dismissTimeInterval: 0,
      });
    } catch (error) {
      console.warn("结束实时活动失败", error);
    }
    if (activityListenerRef.current) {
      activity.removeUpdateListener(activityListenerRef.current);
      activityListenerRef.current = null;
    }
    activityRef.current = null;
    activityReadyRef.current = false;
  }

  async function startTask(task: Task, options?: { initialElapsedMs?: number; openFocus?: boolean }) {
    // 已经在计时当前任务则忽略
    if (running && activeTaskId === task.id) return;

    // 若切换任务，先结束当前任务
    if ((running || paused) && activeTaskId && activeTaskId !== task.id) {
      const ok = await Dialog.confirm({
        message: `当前任务“${activeTask?.name ?? ""}”未结束，是否结束并切换任务？`,
      });
      if (!ok) return;
      await stopTimer();
    }

    // 从暂停状态继续
    if (!running && paused && activeTaskId === task.id && sessionStartAt) {
      const resumeAt = new Date();
      setSegmentStartAt(resumeAt);
      setRunning(true);
      setPaused(false);
      let activityId: string | null | undefined =
        activityRef.current?.activityId;
      if (activityRef.current?.started) {
        await updateLiveActivity(task, resumeAt, accumulatedMs);
      } else {
        activityId = await startLiveActivity(task, resumeAt, accumulatedMs);
      }
      await persistSessionState({
        taskId: task.id,
        sessionStartAt: sessionStartAt.getTime(),
        segmentStartAt: resumeAt.getTime(),
        accumulatedMs,
        segments: completedSegments,
        running: true,
        paused: false,
        countdownSeconds: sessionCountdownSecondsForTask(task),
        activityId: activityId ?? undefined,
      }, true);
      return;
    }

    // 校验日历
    const calendar = await resolveCalendar(task);
    if (!calendar) return;
    if (task.useCountdown && (task.countdownSeconds ?? 0) <= 0) {
      await Dialog.alert({ message: "倒计时时长无效" });
      return;
    }

    // 启动新会话；若时间轴选择了过去时间，则将会话起点回拨到该时间。
    const now = new Date();
    const initialElapsedMs = Math.max(0, options?.initialElapsedMs ?? 0);
    const start = new Date(now.getTime() - initialElapsedMs);
    sessionStartAtRef.current = start;
    activeTaskRef.current = task;
    noteDraftRef.current = task.noteDraft ?? "";
    setNoteDraft(noteDraftRef.current);
    setActiveTaskId(task.id);
    setSessionStartAt(start);
    setSegmentStartAt(start);
    setAccumulatedMs(0);
    setElapsedMs(initialElapsedMs);
    setCompletedSegments([]);
    setRunning(true);
    setPaused(false);

    if (options?.openFocus) setShowFocusPage(true);

    // 通知与 Live Activity
    await scheduleNotifications(task);
    const activityId = await startLiveActivity(task, now, initialElapsedMs);
    await persistSessionState({
      taskId: task.id,
      sessionStartAt: start.getTime(),
      segmentStartAt: start.getTime(),
      accumulatedMs: 0,
      segments: [],
      running: true,
      paused: false,
      countdownSeconds: sessionCountdownSecondsForTask(task),
      activityId: activityId ?? undefined,
    });
  }

  async function pauseTimer() {
    // 暂停当前计时
    if (!running || !segmentStartAt) return;
    const now = new Date();
    const nowMs = now.getTime();
    const nextSegments = appendCompletedSegment(
      completedSegments,
      segmentStartAt.getTime(),
      nowMs,
    );
    const total = accumulatedMs + (now.getTime() - segmentStartAt.getTime());
    setAccumulatedMs(total);
    setElapsedMs(total);
    setCompletedSegments(nextSegments);
    setSegmentStartAt(null);
    setRunning(false);
    setPaused(true);
    await clearNotifications();
    if (activeTask) {
      await updateLiveActivity(activeTask, now, total, now);
      if (sessionStartAt) {
        await persistSessionState({
          taskId: activeTask.id,
          sessionStartAt: sessionStartAt.getTime(),
          segmentStartAt: undefined,
          accumulatedMs: total,
          segments: nextSegments,
          running: false,
          paused: true,
          countdownSeconds: sessionCountdownSecondsForTask(activeTask),
          activityId: activityRef.current?.activityId,
        }, true);
      }
    }
  }

  async function cancelTimer() {
    // 取消计时但不写入日历事件
    if (!activeTask || (!running && !paused && !sessionStartAt)) return;
    const now = new Date();
    const segmentElapsed =
      running && segmentStartAt ? now.getTime() - segmentStartAt.getTime() : 0;
    const total = accumulatedMs + Math.max(0, segmentElapsed);
    setRunning(false);
    setPaused(false);
    clearTimer();
    setSegmentStartAt(null);
    setAccumulatedMs(0);
    setElapsedMs(0);
    setCompletedSegments([]);
    setRuntimeCountdownSeconds(null);
    runtimeCountdownSecondsRef.current = null;
    await clearNotifications();
    await endLiveActivity(activeTask, now, total);
    if (sessionStartAt) {
      try {
        finishControlSession(String(sessionStartAt.getTime()), "cancelled");
        lastControlUpdateRef.current = loadControlSnapshot()?.updatedAt ?? 0;
      } catch (error) { console.warn("取消状态同步失败", error); }
    }
    await persistSessionState(null);

    // 取消后不应保留本次会话草稿，避免下次启动同任务时带出旧笔记。
    setTasks((prev) => {
      const next = prev.map((t) =>
        t.id === activeTask.id ? { ...t, noteDraft: "" } : t,
      );
      void saveTasks(next);
      return next;
    });
    setNoteDraft("");
    setSessionStartAt(null);
  }

  async function stopTimer(options?: { auto?: boolean }): Promise<boolean> {
    // 结束计时并写入日历
    if (stoppingRef.current || !activeTask || !sessionStartAt || (!running && !paused)) return false;

    stoppingRef.current = true;
    const now = new Date();
    const nowMs = now.getTime();
    const finishingSession: TimerSession = {
      taskId: activeTask.id,
      sessionStartAt: sessionStartAt.getTime(),
      segmentStartAt: running ? segmentStartAt?.getTime() : undefined,
      accumulatedMs,
      segments: completedSegments,
      running,
      paused,
      countdownSeconds: sessionCountdownSecondsForTask(activeTask),
      activityId: activityRef.current?.activityId,
    };
    const { total } = completedSession(finishingSession, nowMs);
    setElapsedMs(total);
    setRunning(false);
    setPaused(false);
    clearTimer();
    await clearNotifications();

    let finalNoteDraft = noteDraftRef.current;
    try {
      finalNoteDraft = await editNote(finalNoteDraft, "完成笔记");
      noteDraftRef.current = finalNoteDraft;
      setNoteDraft(finalNoteDraft);
    } catch {
      // 编辑器无法打开时，仍使用现有笔记保存
    }

    let savedDurationMs = 0;
    setSaving(true);
    const runId = String(sessionStartAt.getTime());
    try {
      const savedSegmentEnds = markControlSaving(runId);
      const saved = await saveCompletedSession(activeTask, finishingSession, finalNoteDraft, nowMs, {
        savedSegmentEnds,
        onSegmentSaved: (index, endAt) => checkpointControlSegment(runId, index, endAt),
      });
      savedDurationMs = saved.savedDurationMs;
      if (!options?.auto) {
        const message =
          saved.savedCount > 0
            ? `已保存到日历（共 ${saved.savedCount} 段）`
            : "有效计时时长为 0，未写入日历";
        await Dialog.alert({ message });
      }
    } catch (e: any) {
      try { restoreControlAfterSaveFailure(runId); }
      catch (error) { console.warn("保存失败后恢复状态失败", error); }
      if (!options?.auto) await Dialog.alert({ message: String(e?.message ?? e) });
      else console.error("保存计时失败", e);
      setRunning(running);
      setPaused(paused);
      setElapsedMs(accumulatedMs);
      if (running) await scheduleNotifications(activeTask);
      stoppingRef.current = false;
      return false;
    } finally {
      setSaving(false);
    }

    // 清理 Live Activity，并刷新主页任务总时长。
    await endLiveActivity(activeTask, now, total);
    try {
      finishControlSession(String(sessionStartAt.getTime()), "stopped");
      lastControlUpdateRef.current = loadControlSnapshot()?.updatedAt ?? 0;
    } catch (error) { console.warn("停止状态同步失败", error); }
    await persistSessionState(null);
    const refreshedBase =
      addTaskDurationToCache(activeTask.id, savedDurationMs) ?? taskDurations;
    void refreshTaskDurations(tasks, refreshedBase);

    // 清空该任务的笔记草稿
    setTasks((prev) => {
      const next = prev.map((t) =>
        t.id === activeTask.id ? { ...t, noteDraft: "" } : t,
      );
      void saveTasks(next);
      return next;
    });
    setNoteDraft("");

    setSessionStartAt(null);
    setSegmentStartAt(null);
    setAccumulatedMs(0);
    setElapsedMs(0);
    setCompletedSegments([]);
    setRuntimeCountdownSeconds(null);
    runtimeCountdownSecondsRef.current = null;
    stoppingRef.current = false;
    return true;
  }

  async function syncControlSnapshot(snapshot?: LiveControlSnapshot): Promise<void> {
    if (!tasksLoadedRef.current || !restoreDoneRef.current) return;
    const current = snapshot ?? loadControlSnapshot();
    if (!current || current.updatedAt <= lastControlUpdateRef.current) return;
    if (current.phase === "saving") return;
    const localRunId = sessionStartAtRef.current?.getTime();
    if (localRunId && String(localRunId) !== current.runId) return;
    lastControlUpdateRef.current = current.updatedAt;

    if (current.phase === "stopped" || current.phase === "cancelled") {
      activityRef.current = null;
      activityReadyRef.current = false;
      activeTaskRef.current = null;
      sessionStartAtRef.current = null;
      segmentStartAtRef.current = null;
      accumulatedMsRef.current = 0;
      completedSegmentsRef.current = [];
      runningRef.current = false;
      pausedRef.current = false;
      runtimeCountdownSecondsRef.current = null;
      noteDraftRef.current = "";
      setActiveTaskId(null);
      setSessionStartAt(null);
      setSegmentStartAt(null);
      setAccumulatedMs(0);
      setElapsedMs(0);
      setCompletedSegments([]);
      setRunning(false);
      setPaused(false);
      setRuntimeCountdownSeconds(null);
      setShowFocusPage(false);
      setNoteDraft("");
      const saved = await loadSession();
      if (saved?.sessionStartAt === Number(current.runId)) await clearSession();
      await clearNotifications();
      const list = await loadTasks();
      const next = list.map(task => task.id === current.task.id ? { ...task, noteDraft: "" } : task);
      await saveTasks(next);
      setTasks(next);
      if (current.phase === "stopped") void refreshTasks({ waitForDurations: true });
      return;
    }

    if (current.phase !== "running" && current.phase !== "paused") return;
    const session = current.session;
    const task = current.task;
    const segmentStart = session.running && session.segmentStartAt ? new Date(session.segmentStartAt) : null;
    const elapsed = session.accumulatedMs + (segmentStart ? Math.max(0, Date.now() - segmentStart.getTime()) : 0);
    activeTaskRef.current = task;
    sessionStartAtRef.current = new Date(session.sessionStartAt);
    segmentStartAtRef.current = segmentStart;
    accumulatedMsRef.current = session.accumulatedMs;
    completedSegmentsRef.current = session.segments ?? [];
    runningRef.current = session.running;
    pausedRef.current = session.paused;
    runtimeCountdownSecondsRef.current = session.countdownSeconds ?? null;
    noteDraftRef.current = current.note;
    setActiveTaskId(task.id);
    setSessionStartAt(new Date(session.sessionStartAt));
    setSegmentStartAt(segmentStart);
    setAccumulatedMs(session.accumulatedMs);
    setElapsedMs(elapsed);
    setCompletedSegments(session.segments ?? []);
    setRunning(session.running);
    setPaused(session.paused);
    setRuntimeCountdownSeconds(session.countdownSeconds ?? null);
    setNoteDraft(current.note);
    await saveSession(session);
    if (session.activityId && activityRef.current?.activityId !== session.activityId) {
      activityRef.current = await LiveActivity.from<TimerActivityState>(session.activityId, ACTIVITY_NAME);
      activityReadyRef.current = Boolean(activityRef.current);
    }
  }

  controlSyncRef.current = async () => {
    try { await syncControlSnapshot(); }
    catch (error) { console.warn("实时活动状态同步失败", error); }
  };

  async function editNote(content: string, title: string): Promise<string> {
    let useEditorForNotes: boolean;
    try {
      const settings = await loadSettings();
      useEditorForNotes = settings.useEditorForNotes;
    } catch {
      useEditorForNotes = true;
    }

    const next = await Navigation.present<string | null>({
      element: useEditorForNotes
        ? <NoteCodeEditorPage title={title} content={content} />
        : <NoteEditorPage title={title} content={content} />,
      modalPresentationStyle: "pageSheet",
    });
    return next == null ? content : String(next);
  }

  async function openNoteEditor() {
    if (Device.isMac) {
      const settings = await loadSettings().catch(() => null);
      setMacPlainNote(noteDraft);
      setMacNoteMode(settings?.useEditorForNotes ? "code" : "plain");
      return;
    }
    await saveFocusNote(await editNote(noteDraft, "笔记"));
  }

  async function saveFocusNote(next: string) {
    noteDraftRef.current = next;
    setNoteDraft(next);
    if (sessionStartAtRef.current) {
      try { saveControlNote(String(sessionStartAtRef.current.getTime()), next); }
      catch (error) { console.warn("实时活动笔记同步失败", error); }
    }
    const snapshot = buildCurrentSessionSnapshot();
    if (snapshot) await persistSessionState(snapshot);
  }

  async function toggleSelectedTimer() {
    if (running || paused) {
      setShowFocusPage(true);
      return;
    }
    if (!selectedTask) {
      await Dialog.alert({ message: "请先添加或选择一个任务" });
      return;
    }
    const countdownSeconds = Math.max(0, timelineOffset) * 60;
    const initialElapsedMs = timelineOffset < 0 ? Math.abs(timelineOffset) * 60000 : 0;
    const taskForSession: Task =
      countdownSeconds > 0
        ? {
            ...selectedTask,
            useCountdown: true,
            countdownSeconds,
          }
        : {
            ...selectedTask,
            useCountdown: false,
            countdownSeconds: undefined,
          };
    setRuntimeCountdownSeconds(countdownSeconds > 0 ? countdownSeconds : null);
    runtimeCountdownSecondsRef.current =
      countdownSeconds > 0 ? countdownSeconds : null;
    setFocusModeText(countdownSeconds > 0 ? "倒计时" : "正计时");
    void selectTask(selectedTask.id);
    await startTask(taskForSession, { initialElapsedMs, openFocus: true });
  }

  function openOverallReport() {
    if (Device.isMac || props.homeScreenMode) {
      setHomeRoute({ kind: "report" });
      return;
    }
    void Navigation.present({
      element: <OverallReportSheet tasks={tasks} />,
    });
  }

  async function refreshSettings() {
    try {
      const settings = await loadSettings();
      setThemeColor(settings.themeColor || DEFAULT_THEME_COLOR);
    } catch {
      setThemeColor(DEFAULT_THEME_COLOR);
    }
  }

  async function openSettings() {
    if (Device.isMac || props.homeScreenMode) {
      setHomeRoute({ kind: "settings" });
      return;
    }
    const next = await Navigation.present<AppSettings>({
      element: <SettingsView />,
    });
    if (next?.themeColor) {
      setThemeColor(next.themeColor);
      return;
    }
    await refreshSettings();
  }

  async function refreshLiveActivityManually() {
    // 手动刷新 Live Activity（用于修复偶发的 UI 卡住/遮罩）
    const now = new Date();
    if (!activeTask || !sessionStartAt) {
      const activities = await collectLiveActivities();
      await endActivities(activities, null);
      await persistSessionState(null);
      return;
    }
    const segmentElapsed =
      running && segmentStartAt ? now.getTime() - segmentStartAt.getTime() : 0;
    const elapsed = accumulatedMs + Math.max(0, segmentElapsed);
    let activityId = activityRef.current?.activityId ?? null;
    if (activityRef.current?.started) {
      await updateLiveActivity(
        activeTask,
        now,
        elapsed,
        paused ? now : undefined,
      );
    } else {
      activityId = await startLiveActivity(activeTask, now, elapsed);
    }
    await persistSessionState({
      taskId: activeTask.id,
      sessionStartAt: sessionStartAt.getTime(),
      segmentStartAt:
        running && segmentStartAt ? segmentStartAt.getTime() : undefined,
      accumulatedMs,
      segments: completedSegments,
      running,
      paused,
      countdownSeconds: sessionCountdownSecondsForTask(activeTask),
      activityId: activityId ?? undefined,
    });
  }

  async function minimizeScript() {
    // 仅在当前环境支持时才执行最小化
    if (!supportsMinimization) return;
    try {
      await Script.minimize();
    } catch (e: any) {
      await Dialog.alert({ message: String(e?.message ?? e) });
    }
  }

  // 按钮统一触觉反馈：mediumImpact
  const withButtonHaptic = (action: () => void | Promise<void>) => () => {
    HapticFeedback.mediumImpact();
    void action();
  };

  // 状态文案
  const selectedTaskTitle = selectedTask?.name ?? "未选择任务";
  const totalDurationMs = tasks.reduce(
    (sum, task) => sum + (taskDurations[task.id] ?? 0),
    0,
  );
  const minTimelineOffset = -Math.max(0, floorToTimelineStep(currentTimelineMinutes));
  const maxTimelineOffset = Math.max(0, floorToTimelineStep(TIMELINE_MAX_MINUTES - currentTimelineMinutes));
  const timelineOffset = Math.max(minTimelineOffset, Math.min(maxTimelineOffset, focusMinutes));
  const countdownMinutes = Math.max(0, timelineOffset);
  const targetClock = formatClockTime(new Date(Date.now() + timelineOffset * 60000));
  const startButtonTitle = running || paused ? "计时中" : "Start";
  const timerModeText = countdownMinutes > 0
    ? formatCompactDuration(countdownMinutes * 60000)
    : "Count Up";
  const taskRowPreviewWidth = Math.max(260, Device.screen.width - 36);

  function handleTimelineChanged(value: number) {
    const next = Math.max(minTimelineOffset, Math.min(maxTimelineOffset, roundToTimelineStep(value)));
    setTimelineTouched(true);
    setFocusMinutes(next);
    if (lastTimelineFeedbackRef.current !== next) {
      lastTimelineFeedbackRef.current = next;
      HapticFeedback.selection();
      playTimelineTickSound();
    }
  }

  function resetTimelineToNow() {
    const next = floorToTimelineStep(currentMinuteOfDay());
    setCurrentTimelineMinutes(next);
    setFocusMinutes(0);
    setTimelineTouched(false);
  }

  async function refreshHome() {
    // 下拉刷新时重新对齐当前时间；计时中不改变用户当前会话。
    const next = floorToTimelineStep(currentMinuteOfDay());
    setCurrentTimelineMinutes(next);
    if (!runningRef.current && !pausedRef.current) {
      setFocusMinutes(0);
      setTimelineTouched(false);
    }
    await refreshTasks({ waitForDurations: true });
  }

  async function cancelFromFocusPage() {
    await cancelTimer();
    setShowFocusPage(false);
    resetTimelineToNow();
  }

  async function stopFromFocusPage() {
    if (!await stopTimer()) return;
    setShowFocusPage(false);
    resetTimelineToNow();
  }

  function returnToHomeFromFocusPage() {
    setShowFocusPage(false);
  }

  async function togglePauseFromFocusPage() {
    if (!activeTask) return;
    if (paused) {
      await startTask(activeTask);
    } else {
      await pauseTimer();
    }
  }

  const focusPage = activeTask ? (
    <FocusTimerPage
      task={activeTask}
      history={focusHistory}
      noteDraft={noteDraft}
      timerFrom={focusTimerFrom}
      timerTo={focusTimerTo}
      timerPauseTime={focusTimerPauseTime}
      timerCountsDown={isCountdown}
      elapsedMs={focusLiveElapsedMs}
      countdownTotalMs={countdownTotalMs}
      themeColor={themeColor}
      modeText={focusModeText}
      statusText={running ? "计时中" : paused ? "已暂停" : "已停止"}
      paused={paused}
      saving={saving}
      embeddedInNavigation={Device.isMac || props.homeScreenMode}
      navigationTransition={homeZoom("home-start")}
      onHome={withButtonHaptic(returnToHomeFromFocusPage)}
      onCancel={withButtonHaptic(cancelFromFocusPage)}
      onPause={withButtonHaptic(togglePauseFromFocusPage)}
      onStop={withButtonHaptic(stopFromFocusPage)}
      onNote={withButtonHaptic(openNoteEditor)}
    />
  ) : (
    <Text> </Text>
  );

  const homeRouteContent = homeRoute?.kind === "report" ? (
    <OverallReportView tasks={tasks} onExit={() => setHomeRoute(null)} embeddedInNavigation navigationTransition={homeZoom("home-menu")} />
  ) : homeRoute?.kind === "settings" ? (
    <SettingsView embeddedInNavigation navigationTransition={homeZoom("home-menu")} onDone={() => {
      setHomeRoute(null);
      void refreshSettings();
    }} />
  ) : homeRoute?.kind === "add" ? (
    <TaskEditView title="添加任务" embeddedInNavigation navigationTransition={homeZoom("home-add")} onSaveTask={async (task) => {
      const saved = await saveNewTask(task);
      if (saved) setHomeRoute(null);
      return saved;
    }} />
  ) : homeRoute?.kind === "edit" ? (
    <TaskEditView title="编辑任务" initial={homeRoute.task} embeddedInNavigation navigationTransition={homeZoom(`task-${homeRoute.task.id}`)} onSaveTask={async (task) => {
      const saved = await saveEditedTask(homeRoute.task, task);
      if (saved) setHomeRoute(null);
      return saved;
    }} />
  ) : homeRoute?.kind === "stats" ? (
    <TaskStatsView task={homeRoute.task} embeddedInNavigation navigationTransition={homeZoom(`task-${homeRoute.task.id}`)} />
  ) : <Text> </Text>;

  const content = (
      <ZStack
        alignment="bottom"
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        navigationTitle="日历番茄钟"
        navigationBarTitleDisplayMode="inline"
        toolbar={{
          topBarLeading: props.homeScreenMode ? (
            <Menu menuIndicator="hidden" label={
              <Image
                systemName="ellipsis.circle"
                matchedTransitionSource={homeZoomNamespace ? { id: "home-menu", namespace: homeZoomNamespace } : undefined}
              />
            }>
              {!Device.isMac && <Button
                title="刷新实时活动"
                action={withButtonHaptic(refreshLiveActivityManually)}
              />}
              <Button
                title="显示报告"
                action={withButtonHaptic(openOverallReport)}
              />
              <Button
                title="设置"
                action={withButtonHaptic(openSettings)}
              />
            </Menu>
          ) : (
            <HStack>
              <Button
                title=""
                systemImage="xmark.circle"
                action={withButtonHaptic(() => Script.exit())}
              />
              {supportsMinimization ? (
                <Button
                  title=""
                  systemImage="minus.circle"
                  action={withButtonHaptic(minimizeScript)}
                />
              ) : null}
            </HStack>
          ),
          principal: props.homeScreenMode ? (
            <Text font="headline" fontWeight="semibold">日历番茄钟</Text>
          ) : undefined,
          topBarTrailing: props.homeScreenMode ? (
            <Button
              title=""
              systemImage="plus.circle"
              matchedTransitionSource={homeZoomNamespace ? { id: "home-add", namespace: homeZoomNamespace } : undefined}
              action={withButtonHaptic(addTask)}
            />
          ) : (
            <HStack>
              <Menu title="" systemImage="ellipsis.circle">
                {!Device.isMac && <Button
                  title="刷新实时活动"
                  action={withButtonHaptic(refreshLiveActivityManually)}
                />}
                <Button
                  title="显示报告"
                  action={withButtonHaptic(openOverallReport)}
                />
                <Button
                  title="设置"
                  action={withButtonHaptic(openSettings)}
                />
              </Menu>
              <Button
                title=""
                systemImage="plus.circle"
                action={withButtonHaptic(addTask)}
              />
            </HStack>
          ),
        }}
        navigationDestination={
          props.homeScreenMode
            ? {
                isPresented: Boolean(homeRoute) || (showFocusPage && Boolean(activeTask)),
                onChanged: (value: boolean) => {
                  if (value) return;
                  if (homeRoute?.kind === "settings") void refreshSettings();
                  setHomeRoute(null);
                  setShowFocusPage(false);
                },
                content: showFocusPage && activeTask ? focusPage : homeRouteContent,
              }
            : undefined
        }
        fullScreenCover={Device.isMac ? undefined : {
          isPresented: !props.homeScreenMode && showFocusPage && Boolean(activeTask),
          onChanged: (value: boolean) => setShowFocusPage(value),
          content: focusPage,
        }}
        sheet={releaseNotesSheet}
      >
        <ScrollView
          refreshable={refreshHome}
        >
          <VStack
            spacing={20}
            padding={{ top: 18, bottom: 230, leading: 18, trailing: 18 }}
            frame={{ maxWidth: "infinity", alignment: "topLeading" as any }}
          >
            {tasks.length ? (
              <ReorderableForEach
                data={tasks}
                active={activeReorderTask}
                onMove={moveTasks}
                builder={(task) => {
                  const duration = taskDurations[task.id] ?? 0;
                  const ratio = totalDurationMs > 0 ? duration / totalDurationMs : 0;
                  const isActive = activeTaskId === task.id && (running || paused);
                  return (
                    <TaskRowCard
                      task={task}
                      duration={duration}
                      durationLoading={taskDurationsLoading}
                      ratio={ratio}
                      active={isActive}
                      themeColor={themeColor}
                      zoomSource={homeZoomNamespace ? { id: `task-${task.id}`, namespace: homeZoomNamespace } : undefined}
                      onTap={() => {
                        if (saving) return;
                        HapticFeedback.mediumImpact();
                        void openTaskStats(task);
                      }}
                      contextMenu={{
                        menuItems: (
                          <VStack>
                            <Button title="查看统计" action={withButtonHaptic(() => openTaskStats(task))} />
                            <Button title="编辑" action={withButtonHaptic(() => editTask(task))} />
                            <Button title="删除" role="destructive" action={withButtonHaptic(() => removeTask(task))} />
                          </VStack>
                        ),
                        preview: (
                          <TaskRowCard
                            task={task}
                            duration={duration}
                            durationLoading={taskDurationsLoading}
                            ratio={ratio}
                            active={isActive}
                            themeColor={themeColor}
                            highlighted
                            previewWidth={taskRowPreviewWidth}
                          />
                        ),
                      }}
                    />
                  );
                }}
              />
            ) : (
              <VStack spacing={10} padding={{ top: 40 }}>
                <Text font="title2" fontWeight="bold">暂无任务</Text>
                <Text foregroundStyle="secondaryLabel">点击右上角新增任务。</Text>
              </VStack>
            )}
          </VStack>
        </ScrollView>

        <VStack
          padding={{ bottom: 8, leading: 18, trailing: 18 }}
          frame={{ maxWidth: "infinity", alignment: "bottom" as any }}
        >
          <VStack
            spacing={10}
            padding={{ top: 13, bottom: 12, leading: 18, trailing: 18 }}
            frame={{ maxWidth: "infinity", alignment: "leading" as any }}
            glassEffect={{ type: "rect", cornerRadius: 34 } as any}
          >
            <HStack>
              <Menu
                label={
                  <HStack spacing={6}>
                    <Text foregroundStyle={themeColor as any} font="headline" lineLimit={1}>
                      {selectedTaskTitle}
                    </Text>
                    <Image systemName="play.fill" foregroundStyle={themeColor as any} imageScale="small" />
                  </HStack>
                }
              >
                {tasks.map((task) => (
                  <Button
                    key={task.id}
                    title={task.name}
                    action={withButtonHaptic(() => selectTask(task.id))}
                  />
                ))}
              </Menu>
              <Spacer />
              <Button
                title={startButtonTitle}
                buttonStyle="borderedProminent"
                tint={running || paused ? "systemRed" : themeColor as any}
                matchedTransitionSource={homeZoomNamespace ? { id: "home-start", namespace: homeZoomNamespace } : undefined}
                disabled={!selectedTask || saving}
                action={withButtonHaptic(toggleSelectedTimer)}
              />
            </HStack>

            <TimeAxis
              value={focusMinutes}
              targetLabel={targetClock}
              durationLabel={timerModeText}
              currentMinute={currentTimelineMinutes}
              tint={themeColor}
              disabled={running || paused}
              minValue={minTimelineOffset}
              maxValue={maxTimelineOffset}
              onChanged={handleTimelineChanged}
            />

        
          </VStack>
        </VStack>
      </ZStack>
  );

  if (props.homeScreenMode) {
    return content;
  }

  async function finishMacNote(value: string | null) {
    if (value !== null) await saveFocusNote(value);
    setMacNoteMode(null);
  }

  return <NavigationStack>{restoringAtLaunch ? (
    <Text frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>正在恢复计时…</Text>
  ) : Device.isMac && showFocusPage && activeTask ? (
    macNoteMode === "code" ? (
      <NoteCodeEditorPage title="笔记" content={noteDraft} onDone={value => void finishMacNote(value)} />
    ) : macNoteMode === "plain" ? (
      <VStack spacing={12} padding={12} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <HStack>
          <Button title="取消" action={() => void finishMacNote(null)} />
          <Spacer />
          <Button title="保存" action={() => void finishMacNote(macPlainNote)} />
        </HStack>
        <TextField title="笔记" axis="vertical" value={macPlainNote} onChanged={setMacPlainNote}
          frame={{ minHeight: 180, maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }} />
      </VStack>
    ) : (
      <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <HStack padding={8}>
          <Button title="返回首页" action={returnToHomeFromFocusPage} />
          <Spacer />
        </HStack>
        {focusPage}
      </VStack>
    )
  ) : Device.isMac && homeRoute ? (
    <VStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      {homeRoute.kind !== "settings" && <HStack padding={8}>
        <Button title="返回" action={() => setHomeRoute(null)} />
        <Spacer />
      </HStack>}
      {homeRouteContent}
    </VStack>
  ) : content}</NavigationStack>;
}
