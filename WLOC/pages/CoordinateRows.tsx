import { Button, Circle, HStack, Image, Rectangle, Spacer, Text, VStack, ZStack } from "scripting";
import type { DriftFix } from "../core/drift";
import type { Coordinate } from "../types";
import { coordinateReadout, formatLatLng, sameDisplayedPoint } from "../utils/coords";
import { buttonSurface } from "./CardGlass";

type CopyFeedback = (message: string) => void;

// 在点击时锁定显示值，避免等待剪贴板授权时读到下一次漂移。
async function copy(text: string, label: string, feedback: CopyFeedback) {
  try {
    await Pasteboard.setString(text);
    feedback(`已复制 ${label} 坐标`);
  } catch {
    feedback("复制失败，请检查剪贴板权限");
  }
}

function coordinateRow(label: string, point: Coordinate, feedback: CopyFeedback) {
  const text = formatLatLng(point.latitude, point.longitude);
  return (
    <Button buttonStyle="plain" accessibilityLabel={`复制 ${label} 坐标 ${text}`} action={() => copy(text, label, feedback)}>
      <HStack spacing={5} frame={{ maxWidth: "infinity", minHeight: 32 }} contentShape="rect">
        <Text font="caption" foregroundStyle="secondaryLabel" frame={{ width: 56, alignment: "leading" }}>{label}</Text>
        <Text font="subheadline" fontDesign="monospaced" foregroundStyle="label" lineLimit={1} minScaleFactor={0.7}>
          {text}
        </Text>
        <Spacer minLength={0} />
        <Image systemName="doc.on.doc" foregroundStyle="systemBlue" font="caption"
          frame={{ width: 28, height: 28 }} {...buttonSurface("circle")} />
      </HStack>
    </Button>
  );
}

export function TargetCoordinates({ selected, target, onFeedback, onPick }: {
  selected: Coordinate | null;
  target: Coordinate | null;
  onFeedback: CopyFeedback;
  onPick: () => void;
}) {
  const readout = selected && coordinateReadout(selected.latitude, selected.longitude);
  const extra = target && (!selected || !sameDisplayedPoint(selected, target))
    ? coordinateReadout(target.latitude, target.longitude) : null;
  return (
    <VStack alignment="leading" spacing={1} frame={{ maxWidth: "infinity" }}>
      <HStack spacing={6}>
        <Text font="footnote" fontWeight="semibold" foregroundStyle="label">当前选点</Text>
        <Text font="caption2" foregroundStyle="secondaryLabel">纬度, 经度</Text>
        <Spacer minLength={0} />
        <Button action={onPick} buttonStyle="plain">
          <HStack spacing={4} padding={{ horizontal: 9, vertical: 6 }} contentShape="rect"
            foregroundStyle="systemBlue" {...buttonSurface("capsule")}>
            <Image systemName="scope" font="footnote" />
            <Text font="caption" fontWeight="medium">精确选点</Text>
          </HStack>
        </Button>
      </HStack>
      {readout ? (
        <>
          {readout.same ? null : coordinateRow("GCJ-02", readout.map, onFeedback)}
          {coordinateRow("WGS-84", readout.wgs84, onFeedback)}
        </>
      ) : (
        <Text font="subheadline" foregroundStyle="secondaryLabel" padding={{ vertical: 6 }}>在地图上点一下即可选点</Text>
      )}
      {extra ? (
        <HStack spacing={6} frame={{ maxWidth: "infinity", minHeight: 23 }}>
          <Text font="caption2" foregroundStyle="secondaryLabel">{extra.same ? "目标 WGS-84" : "目标 GCJ-02"}</Text>
          <Text font="footnote" fontDesign="monospaced" foregroundStyle="label" lineLimit={1} minScaleFactor={0.75}>
            {formatLatLng(extra.map.latitude, extra.map.longitude)}
          </Text>
        </HStack>
      ) : null}
    </VStack>
  );
}

// 圆心是本次确认的目标，正北向上。边缘按配置半径等比缩放，给圆点留出半径。
function DriftIndicator({ fix }: { fix: DriftFix }) {
  const scale = 20 / Math.max(fix.radius, fix.offsetMetres, 0.01);
  const guide = { color: "systemIndigo", opacity: 0.23 } as const;
  return (
    <ZStack frame={{ width: 50, height: 50 }}>
      <Circle stroke={guide} />
      <Circle stroke={guide} frame={{ width: 25, height: 25 }} />
      <Rectangle fill={guide} frame={{ width: 50, height: 0.5 }} />
      <Rectangle fill={guide} frame={{ width: 0.5, height: 50 }} />
      <Circle fill={guide} frame={{ width: 5, height: 5 }} />
      <ZStack offset={{ x: fix.east * scale, y: -fix.north * scale }}
        animation={{ animation: Animation.easeOut(0.38), value: `${fix.east},${fix.north}` }}>
        <Circle fill={{ color: "systemIndigo", opacity: 0.17 }} frame={{ width: 18, height: 18 }} />
        <Circle fill="white" frame={{ width: 10, height: 10 }} />
        <Circle fill="systemIndigo" frame={{ width: 7, height: 7 }} />
      </ZStack>
    </ZStack>
  );
}

// 仅本行订阅设备确认的坐标，心跳不会重绘整张卡片。
export function DriftCoordinates({ driftFix, onFeedback }: { driftFix: Observable<DriftFix | null>; onFeedback: CopyFeedback }) {
  const fix = driftFix.value;
  if (!fix) return null;
  const text = formatLatLng(fix.coordinate.latitude, fix.coordinate.longitude);
  const offset = `偏移 ${fix.offsetMetres.toFixed(2)} m`;
  return (
    <Button buttonStyle="plain" action={() => copy(text, "GPS 漂移", onFeedback)}
      accessibilityLabel={`GPS 漂移 ${fix.radius} 米，${offset}，复制 WGS-84 坐标 ${text}`}>
      <HStack spacing={9} padding={10} frame={{ maxWidth: "infinity" }} contentShape="rect"
        {...buttonSurface({ type: "rect", cornerRadius: 18 }, "rgba(108,88,233,0.11)")}>
        <DriftIndicator fix={fix} />
        <VStack spacing={5} frame={{ maxWidth: "infinity" }}>
          <HStack spacing={4}>
            <Text font="footnote" fontWeight="semibold" foregroundStyle="systemIndigo">GPS 漂移</Text>
            <Text font="caption2" foregroundStyle="secondaryLabel">{`· ${fix.radius} 米`}</Text>
            <Spacer minLength={0} />
            <Text font="footnote" fontWeight="semibold" monospacedDigit foregroundStyle="systemIndigo"
              lineLimit={1} minScaleFactor={0.75} contentTransition="numericText"
              animation={{ animation: Animation.easeOut(0.25), value: offset }}>{offset}</Text>
          </HStack>
          <HStack spacing={5}>
            <Text font="caption2" foregroundStyle="secondaryLabel">WGS-84</Text>
            <Text font="footnote" fontDesign="monospaced" foregroundStyle="label" lineLimit={1} minScaleFactor={0.65}
              contentTransition="numericText" animation={{ animation: Animation.easeOut(0.25), value: text }}>{text}</Text>
            <Spacer minLength={0} />
            <Image systemName="doc.on.doc" font="caption2" foregroundStyle="systemIndigo" />
          </HStack>
        </VStack>
      </HStack>
    </Button>
  );
}
