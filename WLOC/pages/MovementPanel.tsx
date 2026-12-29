// 移动面板：选移动方式与速度，规划路线、导入 GPX、启动摇杆。
//
// 路线与 GPX 最终都归成同一样东西——一串坐标，交给 PathWalker 匀速推进；
// 摇杆则没有预设路径，由手指实时给方向。

import {
  NavigationStack,
  List,
  Section,
  HStack,
  Spacer,
  Text,
  Button,
  Image,
  Slider,
  useState,
  useEffect,
  useRef,
  Navigation,
} from "scripting";
import {
  LAP_OPTIONS,
  MOVEMENT_MODES,
  customSpeed,
  customSpeedRange,
  defaultSpeed,
  isCustomSpeed,
  modeInfo,
  type LapPlan,
  type MovementMode,
  type MovementSelection,
  type MovementSpeed,
} from "../core/movement";
import { RouteSection, type RouteEditor } from "./RouteSection";

interface MovementPanelProps {
  initial: MovementSelection;
  editor: RouteEditor;
  drawnCount: number;
  onImportGPX: (selection: MovementSelection) => Promise<void>;
  onStartJoystick: (selection: MovementSelection) => void;
  /** 进入手绘模式：面板收起，之后点地图就是落点。 */
  onBeginDrawing: () => void;
  onAddDrawnPoint: () => void;
  onUndoDrawnPoint: () => void;
  onClearDrawnPath: () => void;
  onStartDrawnPath: (selection: MovementSelection) => void;
}

export function MovementPanel({
  initial,
  editor,
  drawnCount,
  onImportGPX,
  onStartJoystick,
  onBeginDrawing,
  onAddDrawnPoint,
  onUndoDrawnPoint,
  onClearDrawnPath,
  onStartDrawnPath,
}: MovementPanelProps) {
  const dismiss = Navigation.useDismiss();
  const [mode, setMode] = useState<MovementMode>(initial.mode);
  const [speed, setSpeed] = useState<MovementSpeed>(initial.speed);
  const [lapPlan, setLapPlan] = useState<LapPlan>(initial.lapPlan);
  const [status, setStatus] = useState("");
  const mounted = useRef(true);
  const running = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const busy = status.length > 0;
  const selection: MovementSelection = { mode, speed, lapPlan };
  const currentMode = modeInfo(mode);
  const custom = isCustomSpeed(speed);
  const kmh = speed.metresPerSecond * 3.6;
  const range = customSpeedRange(mode);

  /**
   * 换方式时速度要跟着换——各方式的档位不通用。
   *
   * 自定义速度则保留，但夹进新方式的范围：从驾车 120 km/h 切到步行，
   * 不夹的话就成了「步行 120 km/h」。
   */
  function handleMode(next: MovementMode) {
    if (next === mode || running.current) return;
    if (currentMode.transportType !== modeInfo(next).transportType && editor.preview.value?.roadKey) {
      editor.preview.setValue(null);
    }
    setMode(next);
    if (custom) {
      const { min, max } = customSpeedRange(next);
      setSpeed(customSpeed(Math.min(max, Math.max(min, kmh))));
    } else {
      setSpeed(defaultSpeed(next));
    }
  }

  async function run(task: () => Promise<void>, label: string, errorTitle = "操作失败") {
    if (running.current || !mounted.current) return;
    running.current = true;
    setStatus(label);
    try {
      await task();
    } catch (error) {
      if (mounted.current) {
        const message = error instanceof Error ? error.message : String(error);
        await Dialog.alert({ title: errorTitle, message });
      }
    } finally {
      running.current = false;
      if (mounted.current) setStatus("");
    }
  }

  return (
    <NavigationStack>
      <List
        navigationTitle="移动"
        navigationBarTitleDisplayMode="inline"
        toolbar={{ cancellationAction: <Button title="关闭" action={() => dismiss()} /> }}
      >
        <RouteSection editor={editor} choice={selection} busy={busy} run={run} dismiss={dismiss} />

        <Section header={<Text>移动方式</Text>} disabled={busy}>
          {MOVEMENT_MODES.map((item) => (
            <Button key={item.key} action={() => handleMode(item.key)}>
              <HStack frame={{ maxWidth: "infinity" }} spacing={10}>
                <Image
                  systemName={item.systemImage}
                  foregroundStyle={mode === item.key ? "systemBlue" : "secondaryLabel"}
                  frame={{ width: 24 }}
                />
                <Text foregroundStyle="label">{item.label}</Text>
                <Spacer />
                {mode === item.key ? (
                  <Image systemName="checkmark" foregroundStyle="systemBlue" font="body" />
                ) : null}
              </HStack>
            </Button>
          ))}
        </Section>

        <Section header={<Text>速度</Text>}>
          {currentMode.speeds.map((item) => (
            <Button key={item.title} action={() => setSpeed(item)}>
              <HStack frame={{ maxWidth: "infinity" }} spacing={10}>
                <Image
                  systemName="speedometer"
                  foregroundStyle={speed.metresPerSecond === item.metresPerSecond ? "systemBlue" : "secondaryLabel"}
                  frame={{ width: 24 }}
                />
                <Text foregroundStyle="label">{item.title}</Text>
                <Spacer />
                <Text font="caption" foregroundStyle="secondaryLabel">
                  {(item.metresPerSecond * 3.6).toFixed(1)} km/h
                </Text>
                {speed.metresPerSecond === item.metresPerSecond ? (
                  <Image systemName="checkmark" foregroundStyle="systemBlue" font="body" />
                ) : null}
              </HStack>
            </Button>
          ))}
        </Section>

        <Section
          header={<Text>自定义速度</Text>}
          footer={
            <Text foregroundStyle="tertiaryLabel">
              拖动即切换到自定义。范围按移动方式各不相同——步行拉到 200 km/h 没有意义。
            </Text>
          }
        >
          <HStack frame={{ maxWidth: "infinity" }} spacing={10}>
            <Image
              systemName="slider.horizontal.3"
              foregroundStyle={custom ? "systemBlue" : "secondaryLabel"}
              frame={{ width: 24 }}
            />
            <Text foregroundStyle="label">自定义</Text>
            <Spacer />
            <Text
              font="caption"
              fontWeight={custom ? "semibold" : "regular"}
              foregroundStyle={custom ? "systemBlue" : "secondaryLabel"}
            >
              {kmh.toFixed(1)} km/h
            </Text>
            {custom ? (
              <Image systemName="checkmark" foregroundStyle="systemBlue" font="body" />
            ) : null}
          </HStack>
          <Slider
            value={Math.min(range.max, Math.max(range.min, kmh))}
            min={range.min}
            max={range.max}
            step={range.step}
            onChanged={(value: number) => setSpeed(customSpeed(value))}
            label={<Text>速度</Text>}
            minValueLabel={
              <Text font="caption2" foregroundStyle="tertiaryLabel">
                {range.min}
              </Text>
            }
            maxValueLabel={
              <Text font="caption2" foregroundStyle="tertiaryLabel">
                {range.max}
              </Text>
            }
          />
        </Section>

        <Section
          header={<Text>往返</Text>}
          footer={
            <Text foregroundStyle="tertiaryLabel">
              到达终点后原路折返。路线是单向的，重复只能折返——直接把位置传送回起点会产生坐标跳变。
            </Text>
          }
        >
          {LAP_OPTIONS.map((item) => (
            <Button key={item.id} action={() => setLapPlan(item.id)}>
              <HStack frame={{ maxWidth: "infinity" }} spacing={10}>
                <Image
                  systemName="arrow.triangle.2.circlepath"
                  foregroundStyle={lapPlan === item.id ? "systemBlue" : "secondaryLabel"}
                  frame={{ width: 24 }}
                />
                <Text foregroundStyle="label">{item.label}</Text>
                <Spacer />
                {lapPlan === item.id ? (
                  <Image systemName="checkmark" foregroundStyle="systemBlue" font="body" />
                ) : null}
              </HStack>
            </Button>
          ))}
        </Section>

        <Section
          header={<Text>其他方式</Text>}
          footer={
            <Text foregroundStyle="tertiaryLabel">
              GPX 轨迹按所选速度重走，不跟文件里记录的原速。摇杆以当前选中的坐标为起点。
            </Text>
          }
        >
          <Button
            title="导入 GPX 轨迹"
            systemImage="point.topleft.filled.down.to.point.bottomright.curvepath"
            disabled={busy}
            action={() => void run(async () => {
              await onImportGPX(selection);
              dismiss();
            }, "读取 GPX…")}
          />
          <Button
            title="启动摇杆"
            systemImage="dpad"
            disabled={busy}
            action={() => {
              onStartJoystick(selection);
              dismiss();
            }}
          />
        </Section>

        <Section
          header={<Text>手绘路径</Text>}
          footer={
            <Text foregroundStyle="tertiaryLabel">
              自己点一条路线出来，走法不受道路限制——拉直线穿楼、绕圈都行。
              点「在地图上取点」后面板收起，之后在地图上点一下就落一个点，
              按顺序标号连成折线；地图上那条操作条可以撤销、清空和收笔。
              已有 {drawnCount} 个点，至少两个才能开始。
            </Text>
          }
        >
          <Button
            title="在地图上取点"
            systemImage="scribble.variable"
            disabled={busy}
            action={() => {
              onBeginDrawing();
              dismiss();
            }}
          />
          <Button
            title="添加选中的点"
            systemImage="plus.circle"
            disabled={busy}
            action={onAddDrawnPoint}
          />
          {drawnCount > 0 ? (
            <Button title="撤销上一个点" systemImage="arrow.uturn.backward" action={onUndoDrawnPoint} />
          ) : null}
          {drawnCount > 0 ? (
            <Button title="清空手绘路径" systemImage="trash" foregroundStyle="red" action={onClearDrawnPath} />
          ) : null}
          {drawnCount >= 2 ? (
            <Button
              title="沿手绘路径移动"
              systemImage="play.fill"
              disabled={busy}
              action={() => {
                onStartDrawnPath(selection);
                dismiss();
              }}
            />
          ) : null}
        </Section>

        {busy && (
          <Section>
            <Text font="caption" foregroundStyle="systemOrange">{status}</Text>
          </Section>
        )}
      </List>
    </NavigationStack>
  );
}
