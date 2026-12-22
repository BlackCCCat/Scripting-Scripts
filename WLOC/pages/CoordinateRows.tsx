import { Button, HStack, Image, Spacer, Text, VStack } from "scripting";
import type { DriftFix } from "../core/drift";
import type { Coordinate } from "../types";
import { coordinateReadout, formatLatLng, sameDisplayedPoint } from "../utils/coords";

type CopyFeedback = (message: string) => void;

function coordinateRow(label: string, point: Coordinate, onFeedback: CopyFeedback, copyLabel = label) {
  // 按钮复制当前这一帧的值，避免等待剪贴板授权时读到下一次漂移。
  const text = formatLatLng(point.latitude, point.longitude);
  return (
    <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
      <Text font="caption2" foregroundStyle="secondaryLabel" frame={{ width: 52 }}>
        {label}
      </Text>
      <Text font="subheadline" fontDesign="monospaced" foregroundStyle="label" minScaleFactor={0.8}>
        {text}
      </Text>
      <Spacer />
      <Button
        buttonStyle="borderless"
        accessibilityLabel={`复制 ${copyLabel} 坐标`}
        action={async () => {
          try {
            await Pasteboard.setString(text);
            onFeedback(`已复制 ${copyLabel} 坐标`);
          } catch {
            onFeedback("复制失败，请检查剪贴板权限");
          }
        }}
      >
        <Image systemName="doc.on.doc" foregroundStyle="systemBlue" font="caption" />
      </Button>
    </HStack>
  );
}

export function TargetCoordinates({ target, onFeedback }: { target: Coordinate; onFeedback: CopyFeedback }) {
  const readout = coordinateReadout(target.latitude, target.longitude);
  return (
    <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity" }}>
      {readout.same ? null : coordinateRow("GCJ-02", readout.map, onFeedback)}
      {coordinateRow("WGS-84", readout.wgs84, onFeedback)}
    </VStack>
  );
}

// 单独订阅已确认的位置，心跳不需要重算目标点或刷新整个底部卡片。
export function DriftCoordinates({ driftFix, onFeedback }: { driftFix: Observable<DriftFix | null>; onFeedback: CopyFeedback }) {
  const fix = driftFix.value;
  if (!fix) return null;
  return (
    <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity" }}>
      <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
        <Image systemName="circle.fill" foregroundStyle="systemIndigo" font="caption2" />
        <Text font="subheadline" fontWeight="medium" foregroundStyle="label">GPS 漂移</Text>
        <Spacer />
        <Text font="subheadline" monospacedDigit foregroundStyle="secondaryLabel">
          {`偏移 ${fix.offsetMetres.toFixed(2)} m`}
        </Text>
      </HStack>
      {coordinateRow("WGS-84", fix.coordinate, onFeedback, "GPS 漂移")}
    </VStack>
  );
}

export function SimulationStatus({ selected, target, radius }: {
  selected: Coordinate | null;
  target: Coordinate;
  radius: number;
}) {
  // 仅在选点与原始模拟目标不同时补充目标，漂移不会触发这行。
  const extra = selected && sameDisplayedPoint(selected, target)
    ? null
    : coordinateReadout(target.latitude, target.longitude);
  return (
    <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity" }}>
      <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
        <Image systemName="checkmark.circle.fill" foregroundStyle="systemGreen" font="subheadline" />
        <Text font="subheadline" foregroundStyle="systemGreen">
          {radius > 0 ? `正在模拟 · GPS 漂移 ${radius} 米` : "正在模拟"}
        </Text>
      </HStack>
      {extra ? (
        <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
          <Text font="caption2" foregroundStyle="secondaryLabel">
            {extra.same ? "目标 WGS-84" : "目标 GCJ-02"}
          </Text>
          <Text font="subheadline" fontDesign="monospaced" foregroundStyle="label" minScaleFactor={0.8}>
            {formatLatLng(extra.map.latitude, extra.map.longitude)}
          </Text>
        </HStack>
      ) : null}
    </VStack>
  );
}
