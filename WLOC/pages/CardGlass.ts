import { gradient, type Color, type CommonViewProps, type Shape } from "scripting";
import type { SessionState } from "../types";

export type MovementKind = "none" | "route" | "joystick";

const glass = parseInt(Device.systemVersion, 10) >= 26 && typeof UIGlass !== "undefined";
const panel = { type: "rect", cornerRadius: 30 } as const;

// 玻璃材质只做一层底，状态渐变叠在内层，文字和按钮不随背景染色。
export const cardSurface: CommonViewProps = glass
  ? { glassEffect: { glass: UIGlass.regular(), shape: panel } }
  : { background: { style: "regularMaterial", shape: panel } };

export function buttonSurface(shape: Shape, tint?: Color): CommonViewProps {
  if (glass) {
    const material = UIGlass.regular().interactive();
    return { glassEffect: { glass: tint ? material.tint(tint) : material, shape } };
  }
  return { background: { style: tint ?? "secondarySystemFill", shape } };
}

export function cardPhase(session: SessionState, movement: MovementKind, paused: boolean) {
  if (session !== "active") return session;
  if (movement === "route" && paused) return "paused";
  return movement === "none" ? "active" : movement;
}

// 两侧留色，中部退到透明，避免背景地图和玻璃叠加后盖住数字。
function wash(start: string, end: string) {
  const layer = (alpha: number) => gradient("linear", {
    startPoint: "topLeading",
    endPoint: "bottomTrailing",
    stops: [
      { color: `rgba(${start},${alpha})` as Color, location: 0 },
      { color: `rgba(${start},0.02)` as Color, location: 0.44 },
      { color: `rgba(${end},0.02)` as Color, location: 0.62 },
      { color: `rgba(${end},${(alpha * 0.7).toFixed(3)})` as Color, location: 1 },
    ],
  });
  return { style: { light: layer(0.16), dark: layer(0.23) }, shape: panel };
}

export const phases = {
  idle:       { title: "真实位置", color: "secondaryLabel", background: wash("90,171,255", "96,140,238") },
  connecting: { title: "连接中", color: "systemIndigo", background: wash("120,101,255", "145,92,228") },
  active:     { title: "正在模拟", color: "systemGreen", background: wash("51,209,140", "40,185,175") },
  route:      { title: "轨迹模拟中", color: "systemBlue", background: wash("15,198,216", "35,122,255") },
  joystick:   { title: "摇杆中", color: "systemTeal", background: wash("47,192,180", "19,159,230") },
  paused:     { title: "已暂停", color: "systemOrange", background: wash("255,166,25", "255,139,61") },
} as const;
