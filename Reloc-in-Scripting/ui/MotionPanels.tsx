/**
 * 轨迹模拟 / 虚拟摇杆 界面组件（移植自 Reukix/Reloc v1.0.5–v1.0.7 MapPickerView 轨迹卡片、
 * JoystickPadView、自由配速面板与收藏路线快捷栏）
 */
import {
  Button,
  Capsule,
  Circle,
  Divider,
  HStack,
  Image,
  List,
  Menu,
  NavigationStack,
  Picker,
  ProgressView,
  ScrollView,
  Section,
  Slider,
  Spacer,
  Text,
  TextField,
  Toggle,
  VStack,
  ZStack,
  type Color,
  useState,
} from "scripting";
import {
  CONTROL_MODES,
  LOOP_MODES,
  PRESETS,
  RouteGeometry,
  mpsToPace,
  paceToMps,
  type LocationControlMode,
  type RoutePlanningResult,
  type RouteTransportPreset,
  type RouteWaypoint,
  type SavedRoute,
  type TrajectoryProgress,
} from "../core/trajectory";
import { JOYSTICK_SPEED_PRESETS, type JoystickProgress } from "../core/joystick";
import type { RoutePrefs } from "../utils/storage";
import { RelocPrimaryButton } from "./components";
import { RELOC_COLORS, floatingCardStyle, floatingPillStyle } from "./theme";

import { t } from "../utils/tr";
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function currentSpeedMps(prefs: RoutePrefs): number {
  return prefs.speedByPreset[prefs.preset] ?? PRESETS[prefs.preset].defaultSpeedMps;
}

function speedLabel(prefs: RoutePrefs, mps: number): string {
  return PRESETS[prefs.preset].usesPaceControl
    ? RouteGeometry.formatPaceSeconds(mpsToPace(mps))
    : RouteGeometry.formatSpeedKmh(mps);
}

// ── 模式切换 ────────────────────────────────────────────────────

export function ControlModePicker(props: {
  mode: LocationControlMode;
  disabled: boolean;
  onChange: (mode: LocationControlMode) => void;
}) {
  return (
    <Picker
      title={t("模式")}
      pickerStyle="segmented"
      value={props.mode}
      disabled={props.disabled}
      onChanged={(v: string) => {
        HapticFeedback.selection();
        props.onChange(v as LocationControlMode);
      }}
    >
      {CONTROL_MODES.map((m) => (
        <Text key={m.id} tag={m.id}>
          {t(m.title)}
        </Text>
      ))}
    </Picker>
  );
}

// ── 小部件 ──────────────────────────────────────────────────────

function Chip(props: { title: string; icon?: string; active?: boolean; tint?: Color; action: () => void }) {
  const tint = props.tint ?? RELOC_COLORS.accent;
  return (
    <Button
      buttonStyle="plain"
      action={() => {
        HapticFeedback.lightImpact();
        props.action();
      }}
    >
      <HStack
        spacing={4}
        padding={{ horizontal: 10, vertical: 6 }}
        background={{ style: props.active ? tint : "rgba(142, 142, 147, 0.14)", shape: "capsule" }}
        contentShape="capsule"
      >
        {props.icon ? (
          <Image systemName={props.icon} font="caption" foregroundStyle={props.active ? "white" : "label"} />
        ) : null}
        <Text font="caption" fontWeight="semibold" foregroundStyle={props.active ? "white" : "label"} lineLimit={1}>
          {props.title}
        </Text>
      </HStack>
    </Button>
  );
}

function RoundIcon(props: { icon: string; tint?: Color; disabled?: boolean; action: () => void }) {
  return (
    <Button
      buttonStyle="plain"
      disabled={props.disabled}
      action={() => {
        HapticFeedback.lightImpact();
        props.action();
      }}
    >
      <ZStack
        frame={{ width: 32, height: 32 }}
        background={{ style: "rgba(142, 142, 147, 0.14)", shape: "circle" }}
        contentShape="circle"
        opacity={props.disabled ? 0.4 : 1}
      >
        <Image systemName={props.icon} font="caption" fontWeight="bold" foregroundStyle={props.tint ?? "label"} />
      </ZStack>
    </Button>
  );
}

function Metric(props: { title: string; value: string; tint?: Color }) {
  return (
    <VStack alignment="leading" spacing={1} frame={{ maxWidth: "infinity", alignment: "leading" as any }}>
      <Text font="caption2" foregroundStyle="secondaryLabel">
        {props.title}
      </Text>
      <Text font="subheadline" fontWeight="semibold" monospacedDigit foregroundStyle={props.tint ?? "label"} lineLimit={1}>
        {props.value}
      </Text>
    </VStack>
  );
}

/** 速度 / 配速调节行：- 值 +，点击值打开自由配速面板 */
function SpeedStepperRow(props: {
  prefs: RoutePrefs;
  mps: number;
  onChangeMps: (mps: number) => void;
  onOpenPanel: () => void;
}) {
  const spec = PRESETS[props.prefs.preset];
  function step(dir: 1 | -1) {
    if (spec.usesPaceControl) {
      // 配速步进 5 s/km（数值越大越慢）
      const pace = clamp(Math.round(mpsToPace(props.mps) / 5) * 5 - dir * 5, spec.paceRangeSecondsPerKm[0], spec.paceRangeSecondsPerKm[1]);
      props.onChangeMps(paceToMps(pace));
    } else {
      const kmh = clamp(props.mps * 3.6 + dir * spec.speedStepKmh, spec.speedRangeKmh[0], spec.speedRangeKmh[1]);
      props.onChangeMps(kmh / 3.6);
    }
  }
  return (
    <HStack spacing={8}>
      <RoundIcon icon="minus" action={() => step(-1)} />
      <Button buttonStyle="plain" action={props.onOpenPanel}>
        <HStack
          spacing={6}
          padding={{ horizontal: 12, vertical: 6 }}
          background={{ style: "rgba(43, 115, 245, 0.12)", shape: "capsule" }}
          contentShape="capsule"
        >
          <Image systemName={spec.icon} font="caption" foregroundStyle={RELOC_COLORS.accent} />
          <Text font="subheadline" fontWeight="bold" monospacedDigit foregroundStyle={RELOC_COLORS.accent}>
            {speedLabel(props.prefs, props.mps)}
          </Text>
          {spec.usesPaceControl ? (
            <Text font="caption2" foregroundStyle="secondaryLabel">
              {RouteGeometry.formatSpeedKmh(props.mps)}
            </Text>
          ) : null}
        </HStack>
      </Button>
      <RoundIcon icon="plus" action={() => step(1)} />
    </HStack>
  );
}

// ── 自由配速面板（Sheet） ────────────────────────────────────────

export function PaceSheet(props: {
  prefs: RoutePrefs;
  mps: number;
  onChangeMps: (mps: number) => void;
  onDismiss: () => void;
}) {
  const spec = PRESETS[props.prefs.preset];
  const pace = Math.round(mpsToPace(props.mps));
  const [kmhText, setKmhText] = useState((props.mps * 3.6).toFixed(1));
  return (
    <NavigationStack>
      <List
        navigationTitle={spec.usesPaceControl ? t("自由配速") : t("自由速度")}
        navigationBarTitleDisplayMode="inline"
        toolbar={{ confirmationAction: <Button title={t("完成")} action={props.onDismiss} /> }}
        presentationDetents={["medium", "large"]}
      >
        <Section header={<Text>{t("{0} · 当前 {1}", t(spec.title), speedLabel(props.prefs, props.mps))}</Text>}>
          {spec.usesPaceControl ? (
            <>
              <HStack>
                <Text>{t("分")}</Text>
                <Spacer />
                <Button title="−" action={() => props.onChangeMps(paceToMps(clamp(pace - 60, spec.paceRangeSecondsPerKm[0], spec.paceRangeSecondsPerKm[1])))} />
                <Text monospacedDigit frame={{ width: 44 }}>{String(Math.floor(pace / 60))}</Text>
                <Button title="+" action={() => props.onChangeMps(paceToMps(clamp(pace + 60, spec.paceRangeSecondsPerKm[0], spec.paceRangeSecondsPerKm[1])))} />
              </HStack>
              <HStack>
                <Text>{t("秒")}</Text>
                <Spacer />
                <Button title="−" action={() => props.onChangeMps(paceToMps(clamp(pace - 1, spec.paceRangeSecondsPerKm[0], spec.paceRangeSecondsPerKm[1])))} />
                <Text monospacedDigit frame={{ width: 44 }}>{String(pace % 60).padStart(2, "0")}</Text>
                <Button title="+" action={() => props.onChangeMps(paceToMps(clamp(pace + 1, spec.paceRangeSecondsPerKm[0], spec.paceRangeSecondsPerKm[1])))} />
              </HStack>
              <Slider
                min={spec.paceRangeSecondsPerKm[0]}
                max={spec.paceRangeSecondsPerKm[1]}
                step={5}
                value={pace}
                onChanged={(v: number) => props.onChangeMps(paceToMps(v))}
              />
            </>
          ) : (
            <Slider
              min={spec.speedRangeKmh[0]}
              max={spec.speedRangeKmh[1]}
              step={spec.speedStepKmh}
              value={clamp(props.mps * 3.6, spec.speedRangeKmh[0], spec.speedRangeKmh[1])}
              onChanged={(v: number) => {
                setKmhText(v.toFixed(1));
                props.onChangeMps(v / 3.6);
              }}
            />
          )}
        </Section>

        <Section header={<Text>{t("常用")}</Text>}>
          <ScrollView axes="horizontal" scrollIndicator="hidden">
            <HStack spacing={8}>
              {spec.usesPaceControl
                ? spec.quickPacePresetsSeconds.map((s) => (
                    <Chip
                      key={String(s)}
                      title={RouteGeometry.formatPaceSeconds(s)}
                      active={Math.abs(pace - s) < 1}
                      action={() => props.onChangeMps(paceToMps(s))}
                    />
                  ))
                : spec.quickSpeedPresetsKmh.map((k) => (
                    <Chip
                      key={String(k)}
                      title={`${k} km/h`}
                      active={Math.abs(props.mps * 3.6 - k) < 0.3}
                      action={() => {
                        setKmhText(k.toFixed(1));
                        props.onChangeMps(k / 3.6);
                      }}
                    />
                  ))}
            </HStack>
          </ScrollView>
        </Section>

        <Section header={<Text>{t("直接输入 km/h")}</Text>}>
          <HStack>
            <TextField
              title="km/h"
              value={kmhText}
              onChanged={setKmhText}
              keyboardType="decimalPad"
            />
            <Button
              title={t("应用")}
              action={() => {
                const v = parseFloat(kmhText.replace(",", "."));
                if (Number.isFinite(v) && v > 0) props.onChangeMps(clamp(v, 0.5, 180) / 3.6);
              }}
            />
          </HStack>
        </Section>
      </List>
    </NavigationStack>
  );
}

// ── 收藏路线 Sheet ──────────────────────────────────────────────

export function SavedRoutesSheet(props: {
  routes: SavedRoute[];
  onLoad: (route: SavedRoute) => void;
  onRename: (id: string, name: string) => void;
  onRemove: (id: string) => void;
  onExport: (route: SavedRoute) => void;
  onImport: () => void;
  onDismiss: () => void;
}) {
  async function rename(route: SavedRoute) {
    const name = await Dialog.prompt({ title: t("重命名路线"), defaultValue: route.name });
    if (name != null && name.trim()) props.onRename(route.id, name);
  }
  return (
    <NavigationStack>
      <List
        navigationTitle={t("收藏路线")}
        navigationBarTitleDisplayMode="inline"
        toolbar={{
          cancellationAction: <Button title={t("导入 GPX")} action={props.onImport} />,
          confirmationAction: <Button title={t("完成")} action={props.onDismiss} />,
        }}
      >
        {props.routes.length === 0 ? (
          <Text foregroundStyle="secondaryLabel">{t("还没有收藏路线。规划好轨迹后点「保存」，或导入 GPX。")}</Text>
        ) : (
          props.routes.map((r) => (
            <Button key={r.id} buttonStyle="plain" action={() => props.onLoad(r)}>
              <HStack
                spacing={10}
                contentShape="rect"
                trailingSwipeActions={{
                  allowsFullSwipe: false,
                  actions: [
                    <Button title={t("删除")} role="destructive" action={() => props.onRemove(r.id)} />,
                    <Button title={t("重命名")} action={() => void rename(r)} />,
                    <Button title={t("导出")} action={() => props.onExport(r)} />,
                  ],
                }}
              >
                <Image systemName={r.isFreehand ? "scribble.variable" : PRESETS[r.preset]?.icon ?? "map"} foregroundStyle={RELOC_COLORS.accent} />
                <VStack alignment="leading" spacing={2}>
                  <Text font="subheadline" fontWeight="semibold" lineLimit={1}>
                    {r.name}
                  </Text>
                  <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>
                    {`${t(PRESETS[r.preset]?.title ?? "")} · ${RouteGeometry.formatDistance(r.totalDistanceMeters)} · ${t(LOOP_MODES.find((l) => l.id === r.loopMode)?.title ?? "")}`}
                  </Text>
                </VStack>
                <Spacer />
                <Image systemName="chevron.right" font="caption" foregroundStyle="tertiaryLabel" />
              </HStack>
            </Button>
          ))
        )}
      </List>
    </NavigationStack>
  );
}

// ── 轨迹卡片 ────────────────────────────────────────────────────

export interface RouteCardProps {
  prefs: RoutePrefs;
  onChangePrefs: (next: RoutePrefs) => void;
  waypoints: RouteWaypoint[];
  planned: RoutePlanningResult | null;
  planning: boolean;
  isFreehand: boolean;
  drawing: boolean;
  savedRoutes: SavedRoute[];
  isRunning: boolean;
  isRouteRunning: boolean;
  authenticated: boolean;
  canStart: boolean;
  progress: TrajectoryProgress | null;
  onToggleDrawing: () => void;
  onUndo: () => void;
  onClear: () => void;
  onReverse: () => void;
  onSave: () => void;
  onOpenSaved: () => void;
  onLoadSaved: (route: SavedRoute) => void;
  onOpenPace: () => void;
  onStart: () => void;
  onStop: () => void;
  onPauseToggle: () => void;
}

export function RouteCard(props: RouteCardProps) {
  const { prefs, planned, progress } = props;
  const spec = PRESETS[prefs.preset];
  const mps = currentSpeedMps(prefs);
  const set = (patch: Partial<RoutePrefs>) => props.onChangePrefs({ ...prefs, ...patch });
  const total = planned?.totalDistanceMeters ?? 0;

  if (props.isRouteRunning && progress) {
    const status = progress.isCompleted
      ? t("已完成")
      : progress.isWaitingForStartLock
        ? t("等待定位锁定…")
        : progress.isPaused
          ? t("已暂停")
          : progress.isBriefStopping
            ? t("短暂停顿中")
            : progress.isReversing
              ? t("返程中")
              : t("行进中");
    const goalText =
      progress.targetTotalDistanceMeters != null
        ? `${RouteGeometry.formatDistance(progress.cumulativeTraveledMeters)} / ${RouteGeometry.formatDistance(progress.targetTotalDistanceMeters)}`
        : progress.targetLaps != null
          ? t("第 {0} / {1} 圈", Math.min(progress.lapCount, progress.targetLaps), progress.targetLaps)
          : `${RouteGeometry.formatDistance(progress.traveledMeters)} / ${RouteGeometry.formatDistance(progress.totalDistanceMeters)}`;
    const remainingMeters =
      progress.targetTotalDistanceMeters != null
        ? progress.targetTotalDistanceMeters - progress.cumulativeTraveledMeters
        : progress.isReversing
          ? progress.traveledMeters
          : progress.totalDistanceMeters - progress.traveledMeters;
    return (
      <VStack alignment="leading" spacing={10}>
        <HStack spacing={8}>
          <Image systemName={spec.icon} foregroundStyle={RELOC_COLORS.emerald} />
          <Text font="headline">{t("轨迹模拟 · {0}", status)}</Text>
          <Spacer />
          {prefs.loopMode !== "once" ? (
            <Text font="caption" foregroundStyle="secondaryLabel">{t("第 {0} 圈", progress.lapCount)}</Text>
          ) : null}
        </HStack>
        <ProgressView value={progress.progress} total={1} tint={RELOC_COLORS.emerald} />
        <HStack spacing={8}>
          <Metric title={t("进度")} value={goalText} />
          <Metric title={spec.usesPaceControl ? t("配速") : t("速度")} value={speedLabel(prefs, Math.max(progress.currentSpeedMps, 0.01))} tint={RELOC_COLORS.accent} />
          <Metric title={t("航向")} value={RouteGeometry.formatHeading(progress.bearingDegrees)} />
          <Metric title={t("剩余")} value={RouteGeometry.formatETA(remainingMeters / Math.max(0.3, mps))} />
        </HStack>
        <SpeedStepperRow prefs={prefs} mps={mps} onChangeMps={(v) => set({ speedByPreset: { ...prefs.speedByPreset, [prefs.preset]: v } })} onOpenPanel={props.onOpenPace} />
        <HStack spacing={10}>
          <RelocPrimaryButton
            title={progress.isPaused ? t("继续") : t("暂停")}
            systemImage={progress.isPaused ? "play.fill" : "pause.fill"}
            variant="prominent"
            tint={RELOC_COLORS.amber}
            disabled={progress.isCompleted || progress.isWaitingForStartLock}
            action={props.onPauseToggle}
          />
          <RelocPrimaryButton title={t("停止模拟")} systemImage="stop.fill" variant="prominent" tint={RELOC_COLORS.crimson} action={props.onStop} />
        </HStack>
      </VStack>
    );
  }

  const hint = props.drawing
    ? t("单指在地图上描画路线，松手后可继续续画；靠近起点松手自动闭合")
    : props.waypoints.length === 0
      ? t("点击地图添加起点与途经点（至少 2 个），或切换手绘 / 载入收藏路线")
      : props.waypoints.length === 1 && !props.isFreehand
        ? t("再点一个途经点即可规划路线")
        : props.planning
          ? t("正在规划路线…")
          : planned
            ? t("{0} · 约 {1}{2}", RouteGeometry.formatDistance(total), RouteGeometry.formatETA(total / Math.max(0.3, mps)), planned.usedRoadRouting ? t(" · 已贴路") : props.isFreehand ? t(" · 手绘") : t(" · 直线"))
            : "";

  return (
    <VStack alignment="leading" spacing={10}>
      <HStack spacing={8}>
        <Text font="headline">{t("轨迹模拟")}</Text>
        {props.planning ? <ProgressView controlSize="small" /> : null}
        <Spacer />
        <RoundIcon icon="scribble.variable" tint={props.drawing ? RELOC_COLORS.emerald : "label"} action={props.onToggleDrawing} />
        <RoundIcon icon="arrow.uturn.backward" disabled={props.waypoints.length === 0 && !props.isFreehand} action={props.onUndo} />
        <RoundIcon icon="arrow.left.arrow.right" disabled={!planned} action={props.onReverse} />
        <RoundIcon icon="trash" tint={RELOC_COLORS.crimson} disabled={props.waypoints.length === 0 && !planned} action={props.onClear} />
        <RoundIcon icon="bookmark.fill" tint={props.savedRoutes.length > 0 ? RELOC_COLORS.accent : "label"} action={props.onOpenSaved} />
      </HStack>

      <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={2}>
        {hint}
      </Text>

      {props.savedRoutes.length > 0 ? (
        <ScrollView axes="horizontal" scrollIndicator="hidden">
          <HStack spacing={6}>
            {props.savedRoutes.slice(0, 12).map((r) => (
              <Chip key={r.id} title={r.name} icon={r.isFreehand ? "scribble.variable" : PRESETS[r.preset]?.icon} action={() => props.onLoadSaved(r)} />
            ))}
          </HStack>
        </ScrollView>
      ) : null}

      <HStack spacing={6}>
        {(Object.keys(PRESETS) as RouteTransportPreset[]).map((p) => (
          <Chip key={p} title={t(PRESETS[p].title)} icon={PRESETS[p].icon} active={prefs.preset === p} action={() => set({ preset: p })} />
        ))}
      </HStack>

      <HStack spacing={8}>
        <SpeedStepperRow prefs={prefs} mps={mps} onChangeMps={(v) => set({ speedByPreset: { ...prefs.speedByPreset, [prefs.preset]: v } })} onOpenPanel={props.onOpenPace} />
        <Spacer />
      </HStack>

      <HStack spacing={6}>
        {LOOP_MODES.map((l) => (
          <Chip key={l.id} title={t(l.title)} icon={l.icon} active={prefs.loopMode === l.id} tint={RELOC_COLORS.emerald} action={() => set({ loopMode: l.id })} />
        ))}
        <Spacer />
        <Menu
          label={
            <HStack spacing={4} padding={{ horizontal: 10, vertical: 6 }} {...floatingPillStyle()}>
              <Image systemName={prefs.goalKind === "distance" ? "ruler" : prefs.goalKind === "laps" ? "repeat" : "infinity"} font="caption" />
              <Text font="caption" fontWeight="semibold">
                {prefs.goalKind === "distance" ? `${prefs.goalDistanceKm} km` : prefs.goalKind === "laps" ? t("{0} 圈", prefs.goalLaps) : t("不限")}
              </Text>
            </HStack>
          }
        >
          <Section header={<Text>{t("自动停止")}</Text>}>
            <Button title={t("不限")} action={() => set({ goalKind: "none" })} />
            {[1, 3, 5, 10, 21.1, 42.2].map((km) => (
              <Button key={`d${km}`} title={t("目标里程 {0} km", km)} action={() => set({ goalKind: "distance", goalDistanceKm: km })} />
            ))}
            {[1, 2, 3, 5, 10].map((n) => (
              <Button key={`l${n}`} title={t("目标圈数 {0} 圈", n)} action={() => set({ goalKind: "laps", goalLaps: n, loopMode: prefs.loopMode === "once" ? "loop" : prefs.loopMode })} />
            ))}
          </Section>
        </Menu>
      </HStack>

      <HStack spacing={12}>
        <Toggle title={t("拟真波动")} value={prefs.realisticMotion} onChanged={(v: boolean) => set({ realisticMotion: v })} toggleStyle="switch" font="caption" />
        <Toggle title={t("红绿灯")} value={prefs.briefStops} onChanged={(v: boolean) => set({ briefStops: v })} toggleStyle="switch" font="caption" />
      </HStack>
      <HStack spacing={12}>
        <Toggle title={t("贴路规划")} value={prefs.roadSnapping} onChanged={(v: boolean) => set({ roadSnapping: v })} toggleStyle="switch" font="caption" />
        <Menu
          label={
            <HStack spacing={4} padding={{ horizontal: 10, vertical: 6 }} {...floatingPillStyle()}>
              <Image systemName="flag.fill" font="caption" />
              <Text font="caption" fontWeight="semibold">{t("起跑 {0}%", Math.round(prefs.startProgress * 100))}</Text>
            </HStack>
          }
        >
          {[0, 0.1, 0.25, 0.5, 0.75, 0.9, 0.95].map((v) => (
            <Button key={String(v)} title={t("从 {0}% 处开始", Math.round(v * 100))} action={() => set({ startProgress: v })} />
          ))}
        </Menu>
      </HStack>

      <HStack spacing={10}>
        <RelocPrimaryButton
          title={props.isRunning ? t("切换为轨迹") : t("开始轨迹")}
          systemImage="figure.walk.motion"
          variant="prominent"
          tint={RELOC_COLORS.accent}
          disabled={!props.canStart || !planned || props.planning || props.drawing}
          action={props.onStart}
        />
        <RelocPrimaryButton title={t("保存")} systemImage="bookmark" variant="glass" compact disabled={!planned} action={props.onSave} />
        {props.isRunning ? (
          <RelocPrimaryButton title={t("停止")} systemImage="stop.fill" variant="prominent" tint={RELOC_COLORS.crimson} compact action={props.onStop} />
        ) : null}
      </HStack>
    </VStack>
  );
}

// ── 摇杆卡片 ────────────────────────────────────────────────────

export function JoystickCard(props: {
  prefs: RoutePrefs;
  onChangePrefs: (next: RoutePrefs) => void;
  isRunning: boolean;
  isJoystickRunning: boolean;
  canStart: boolean;
  startName: string;
  progress: JoystickProgress | null;
  onStart: () => void;
  onStop: () => void;
  onToggleCruise: () => void;
}) {
  const { prefs, progress } = props;
  const set = (patch: Partial<RoutePrefs>) => props.onChangePrefs({ ...prefs, ...patch });
  return (
    <VStack alignment="leading" spacing={10}>
      <HStack spacing={8}>
        <Image systemName="gamecontroller.fill" foregroundStyle={props.isJoystickRunning ? RELOC_COLORS.emerald : RELOC_COLORS.accent} />
        <Text font="headline">
          {props.isJoystickRunning
            ? progress?.isWaitingForStartLock
              ? t("虚拟摇杆 · 等待定位锁定…")
              : progress?.isCruiseLocked
                ? t("虚拟摇杆 · 航向巡航")
                : t("虚拟摇杆")
            : t("虚拟摇杆")}
        </Text>
        <Spacer />
        <Text font="caption" fontWeight="semibold" monospacedDigit foregroundStyle={RELOC_COLORS.accent}>
          {`${prefs.joystickSpeedKmh.toFixed(0)} km/h`}
        </Text>
      </HStack>

      {props.isJoystickRunning && progress ? (
        <HStack spacing={8}>
          <Metric title={t("速度")} value={RouteGeometry.formatSpeedKmh(progress.currentSpeedMps)} tint={RELOC_COLORS.accent} />
          <Metric title={t("航向")} value={RouteGeometry.formatHeading(progress.headingDegrees)} />
          <Metric title={t("已移动")} value={RouteGeometry.formatDistance(progress.traveledMeters)} />
        </HStack>
      ) : (
        <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={2}>
          {t("从「{0}」出发。点击地图可改起点；开始后用左下角摇杆推动方向，锁定航向可后台巡航。", props.startName)}
        </Text>
      )}

      <HStack spacing={6}>
        {JOYSTICK_SPEED_PRESETS.map((p) => (
          <Chip key={p.title} title={t(p.title)} icon={p.icon} active={Math.abs(prefs.joystickSpeedKmh - p.kmh) < 0.5} action={() => set({ joystickSpeedKmh: p.kmh })} />
        ))}
      </HStack>
      <Slider
        min={1}
        max={120}
        step={1}
        value={clamp(prefs.joystickSpeedKmh, 1, 120)}
        onChanged={(v: number) => set({ joystickSpeedKmh: v })}
      />

      <HStack spacing={10}>
        {props.isJoystickRunning ? (
          <>
            <RelocPrimaryButton
              title={progress?.isCruiseLocked ? t("解除巡航") : t("锁定航向巡航")}
              systemImage={progress?.isCruiseLocked ? "lock.open.fill" : "location.north.line.fill"}
              variant="prominent"
              tint={progress?.isCruiseLocked ? RELOC_COLORS.amber : RELOC_COLORS.emerald}
              action={props.onToggleCruise}
            />
            <RelocPrimaryButton title={t("停止")} systemImage="stop.fill" variant="prominent" tint={RELOC_COLORS.crimson} compact action={props.onStop} />
          </>
        ) : (
          <>
            <RelocPrimaryButton
              title={props.isRunning ? t("切换为摇杆") : t("开始摇杆")}
              systemImage="gamecontroller.fill"
              variant="prominent"
              tint={RELOC_COLORS.accent}
              disabled={!props.canStart}
              action={props.onStart}
            />
            {props.isRunning ? (
              <RelocPrimaryButton title={t("停止")} systemImage="stop.fill" variant="prominent" tint={RELOC_COLORS.crimson} compact action={props.onStop} />
            ) : null}
          </>
        )}
      </HStack>
    </VStack>
  );
}

// ── 360° 摇杆 ──────────────────────────────────────────────────

export function JoystickPad(props: {
  headingDegrees: number;
  isMoving: boolean;
  isCruiseLocked: boolean;
  isWaitingForLock: boolean;
  onVector: (magnitude: number, headingDegrees: number | null) => void;
}) {
  const outer = 134;
  const knob = 48;
  const maxR = (outer - knob) / 2;
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [dragHeading, setDragHeading] = useState<number | null>(null);
  const activeHeading = dragHeading ?? props.headingDegrees;
  const ringColor: Color = props.isCruiseLocked ? RELOC_COLORS.emerald : dragging ? RELOC_COLORS.accent : "rgba(255,255,255,0.28)";
  const knobColor: Color = props.isCruiseLocked ? RELOC_COLORS.emerald : RELOC_COLORS.accent;

  function handle(dx: number, dy: number) {
    const dist = Math.hypot(dx, dy);
    const c = Math.min(maxR, dist);
    const ang = Math.atan2(dx, -dy); // 0 = 北（-y），90° = 东（+x）
    const mag = c / Math.max(1, maxR);
    const heading = ((ang * 180) / Math.PI + 360) % 360;
    setOffset({ x: Math.sin(ang) * c, y: -Math.cos(ang) * c });
    setDragHeading(mag > 0.04 ? heading : null);
    props.onVector(mag, mag > 0.04 ? heading : null);
  }

  const label = (t: string, x: number, y: number) => (
    <Text font={{ size: 9, weight: "bold" } as any} fontDesign="rounded" foregroundStyle="secondaryLabel" offset={{ x, y }}>
      {t}
    </Text>
  );

  return (
    <ZStack
      frame={{ width: outer, height: outer }}
      contentShape="circle"
      onDragGesture={{
        minDistance: 0,
        coordinateSpace: "local",
        onChanged: (d) => {
          if (!dragging) {
            setDragging(true);
            HapticFeedback.lightImpact();
          }
          handle(d.translation.width, d.translation.height);
        },
        onEnded: () => {
          setDragging(false);
          setDragHeading(null);
          setOffset({ x: 0, y: 0 });
          props.onVector(0, null);
        },
      }}
    >
      <Circle
        fill="regularMaterial"
        stroke={{ shapeStyle: ringColor, strokeStyle: { lineWidth: props.isCruiseLocked || dragging ? 2 : 0.9 } } as any}
        frame={{ width: outer, height: outer }}
        shadow={{ color: "rgba(0,0,0,0.18)", radius: 12, y: 5 }}
      />
      <Circle
        stroke={{ shapeStyle: "rgba(142,142,147,0.25)", strokeStyle: { lineWidth: 1, dash: [3, 3] } } as any}
        frame={{ width: outer * 0.56, height: outer * 0.56 }}
      />
      {dragging || props.isCruiseLocked || props.isMoving ? (
        <Image
          systemName="arrowtriangle.up.fill"
          font={10}
          foregroundStyle={knobColor}
          offset={{ x: 0, y: -(outer / 2 - 8) }}
          rotationEffect={{ degrees: activeHeading, anchor: { x: 0.5, y: 0.5 + (outer / 2 - 8) / 10 } } as any}
        />
      ) : null}
      {label("N", 0, -outer * 0.36)}
      {label("S", 0, outer * 0.36)}
      {label("W", -outer * 0.36, 0)}
      {label("E", outer * 0.36, 0)}
      <ZStack
        frame={{ width: knob, height: knob }}
        background={{ style: knobColor, shape: "circle" }}
        offset={offset}
        opacity={props.isWaitingForLock ? 0.55 : 1}
        shadow={{ color: "rgba(0,0,0,0.25)", radius: 8, y: 3 }}
      >
        <Image
          systemName={props.isCruiseLocked ? "location.north.fill" : "safari.fill"}
          font="body"
          fontWeight="bold"
          foregroundStyle="white"
          rotationEffect={props.isCruiseLocked ? activeHeading : 0}
        />
      </ZStack>
    </ZStack>
  );
}

/** 运行中位置标点：可旋转方向箭头（同步上游 v1.0.7 方向箭头跟随） */
export function HeadingArrow(props: { bearing: number; tint: Color }) {
  return (
    <ZStack frame={{ width: 30, height: 30 }}>
      <Circle fill="white" frame={{ width: 30, height: 30 }} shadow={{ color: "rgba(0,0,0,0.3)", radius: 3, y: 1 }} />
      <Circle fill={props.tint} frame={{ width: 24, height: 24 }} />
      <Image systemName="location.north.fill" font="caption" fontWeight="bold" foregroundStyle="white" rotationEffect={props.bearing} />
    </ZStack>
  );
}

export function WaypointBadge(props: { index: number; isStart: boolean; isEnd: boolean }) {
  const color: Color = props.isStart ? RELOC_COLORS.emerald : props.isEnd ? RELOC_COLORS.crimson : RELOC_COLORS.accent;
  return (
    <ZStack frame={{ width: 22, height: 22 }}>
      <Circle fill="white" frame={{ width: 22, height: 22 }} />
      <Circle fill={color} frame={{ width: 18, height: 18 }} />
      <Text font={{ size: 10, weight: "bold" } as any} foregroundStyle="white">
        {String(props.index + 1)}
      </Text>
    </ZStack>
  );
}

export { Capsule, Divider };
