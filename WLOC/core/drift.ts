// 在 WGS-84 目标点的局部东、北方向上演算，单位为米。偏移永远不写回目标点。
import type { Coordinate } from "../types";
import type { MovementMode } from "./movement";
import { destination } from "./geo";

export interface DriftState {
  east: number;
  north: number;
  radius: number;
  time: number;
}

export interface DriftFix {
  coordinate: Coordinate;
  east: number;
  north: number;
  radius: number;
  /** 相对本次下发目标的偏移，不受地图重新选点或路线进度影响。 */
  offsetMetres: number;
}

// 车辆移动时减少高频抖动，静止时恢复正常幅度。各模式间继承同一份偏移。
const motionScale: Record<MovementMode, number> = {
  walking: 0.65,
  running: 0.5,
  cycling: 0.35,
  driving: 0.2,
};

/** 计算下一次候选偏移。只有设备确认下发后，调用者才用它替换上次状态。 */
export function nextDrift(
  previous: DriftState | null,
  radius: number,
  mode?: MovementMode,
  now = Date.now(),
  random = Math.random,
): DriftState | null {
  if (!Number.isFinite(radius) || radius <= 0) return null;

  // 最多推进一次心跳的时间。锁屏唤醒后不会一次补完所有漏掉的步数。
  const dt = previous ? Math.max(0, Math.min(4, (now - previous.time) / 1000)) : 4;
  const scale = mode ? motionScale[mode] : 1;
  const east = previous?.east ?? 0;
  const north = previous?.north ?? 0;

  // 二维 OU 过程的精确时间步长公式。80 秒为回归时间常数。
  const decay = Math.exp(-dt / 80);
  const sigma = radius * 0.29 * scale * Math.sqrt(1 - decay * decay);
  // Box-Muller 产生一对独立标准正态变量。
  const noise = sigma * Math.sqrt(-2 * Math.log(1 - random()));
  const angle = 2 * Math.PI * random();
  const dx = (decay - 1) * east + noise * Math.cos(angle);
  const dy = (decay - 1) * north + noise * Math.sin(angle);

  // 限制单步位移，短间隔的移动更新更平滑。调小半径时必须立即回到新范围内。
  const step = Math.hypot(dx, dy);
  const limit = Math.min(radius * 0.2, 1.5) * Math.sqrt(dt / 4) * scale;
  const factor = step > limit ? limit / step : 1;
  const x = east + dx * factor;
  const y = north + dy * factor;
  const distance = Math.hypot(x, y);
  const clamp = distance > radius ? radius / distance : 1;
  return { east: x * clamp, north: y * clamp, radius, time: now };
}

export function driftCoordinate(center: Coordinate, drift: DriftState | null): Coordinate {
  if (!drift) return center;
  const metres = Math.hypot(drift.east, drift.north);
  return metres > 0 ? destination(center, Math.atan2(drift.east, drift.north), metres) : center;
}
