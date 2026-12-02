/**
 * 轨迹模拟引擎（移植自 Reukix/Reloc v1.0.7 `TrajectoryEngine.swift`）
 *
 * - 出行预设：步行 / 跑步 / 骑行 / 驾车（默认速度、配速范围、加速度、转弯减速、横向漂移）
 * - RouteGeometry：测地距离、方位角、偏移、沿线采样与格式化
 * - RoadRoutePlanner：Scripting `MapDirections`（Apple 路线）多途经点贴路规划 + GCJ-02 纠偏 + Open-Meteo 海拔
 * - TrajectoryDriver：在会话 NMEA 循环中按单调时间推进，含拟真配速波动、弯道减速、终点刹车、
 *   往返 / 循环、目标里程 / 圈数、红绿灯短暂停顿、中段起跑与 GPGGA/GPRMC 运动学一致性
 */
import type { TargetLocation } from "../types";
import { CoordinateTransform } from "./nmea";

// ── 枚举与预设 ──────────────────────────────────────────────────

export type LocationControlMode = "fixed" | "route" | "joystick";
export type RouteTransportPreset = "walking" | "running" | "cycling" | "driving";
export type RouteLoopMode = "once" | "roundTrip" | "loop";
export type RouteStopGoalKind = "none" | "distance" | "laps";
export type RouteCreationMode = "road" | "freehand";

export const CONTROL_MODES: { id: LocationControlMode; title: string; icon: string }[] = [
  { id: "fixed", title: "定格", icon: "mappin.circle.fill" },
  { id: "route", title: "轨迹", icon: "point.filled.topleft.down.curvedto.point.bottomright.up" },
  { id: "joystick", title: "摇杆", icon: "gamecontroller.fill" },
];

export interface PresetSpec {
  title: string;
  icon: string;
  defaultSpeedMps: number;
  usesPaceControl: boolean;
  /** 配速滑杆范围（秒/公里） */
  paceRangeSecondsPerKm: [number, number];
  speedRangeKmh: [number, number];
  speedStepKmh: number;
  quickPacePresetsSeconds: number[];
  quickSpeedPresetsKmh: number[];
  paceVarianceFraction: number;
  sharpTurnSpeedFactor: number;
  maxAccelerationMps2: number;
  lateralDriftMeters: number;
  directionsTransportType: "walking" | "automobile";
}

export const PRESETS: Record<RouteTransportPreset, PresetSpec> = {
  walking: {
    title: "步行",
    icon: "figure.walk",
    defaultSpeedMps: 1.4,
    usesPaceControl: true,
    paceRangeSecondsPerKm: [300, 1500],
    speedRangeKmh: [2, 12],
    speedStepKmh: 0.5,
    quickPacePresetsSeconds: [480, 600, 720, 900, 1080],
    quickSpeedPresetsKmh: [],
    paceVarianceFraction: 0.08,
    sharpTurnSpeedFactor: 0.6,
    maxAccelerationMps2: 1.0,
    lateralDriftMeters: 0.45,
    directionsTransportType: "walking",
  },
  running: {
    title: "跑步",
    icon: "figure.run",
    defaultSpeedMps: 3.0,
    usesPaceControl: true,
    paceRangeSecondsPerKm: [120, 720],
    speedRangeKmh: [5, 30],
    speedStepKmh: 0.5,
    quickPacePresetsSeconds: [240, 270, 300, 330, 360, 390, 420, 480],
    quickSpeedPresetsKmh: [],
    paceVarianceFraction: 0.06,
    sharpTurnSpeedFactor: 0.55,
    maxAccelerationMps2: 1.5,
    lateralDriftMeters: 0.55,
    directionsTransportType: "walking",
  },
  cycling: {
    title: "骑行",
    icon: "bicycle",
    defaultSpeedMps: 5.5,
    usesPaceControl: false,
    paceRangeSecondsPerKm: [50, 660],
    speedRangeKmh: [5, 72],
    speedStepKmh: 1,
    quickPacePresetsSeconds: [],
    quickSpeedPresetsKmh: [12, 16, 20, 25, 30, 36],
    paceVarianceFraction: 0.07,
    sharpTurnSpeedFactor: 0.45,
    maxAccelerationMps2: 2.2,
    lateralDriftMeters: 0.45,
    directionsTransportType: "walking",
  },
  driving: {
    title: "驾车",
    icon: "car.fill",
    defaultSpeedMps: 13.9,
    usesPaceControl: false,
    paceRangeSecondsPerKm: [22, 500],
    speedRangeKmh: [10, 160],
    speedStepKmh: 2,
    quickPacePresetsSeconds: [],
    quickSpeedPresetsKmh: [30, 50, 60, 80, 100, 120],
    paceVarianceFraction: 0.05,
    sharpTurnSpeedFactor: 0.35,
    maxAccelerationMps2: 3.5,
    lateralDriftMeters: 0.3,
    directionsTransportType: "automobile",
  },
};

export const LOOP_MODES: { id: RouteLoopMode; title: string; icon: string }[] = [
  { id: "once", title: "单程", icon: "flag.checkered" },
  { id: "roundTrip", title: "往返", icon: "arrow.left.arrow.right" },
  { id: "loop", title: "循环", icon: "repeat" },
];

// ── 数据结构 ────────────────────────────────────────────────────

export interface RoutePoint {
  latitude: number;
  longitude: number;
  altitude: number;
}

/** 途经点（WGS-84 设备坐标） */
export interface RouteWaypoint extends RoutePoint {
  id: string;
  name: string;
}

export interface SavedRoute {
  id: string;
  name: string;
  waypoints: RouteWaypoint[];
  points: RoutePoint[];
  preset: RouteTransportPreset;
  speedMetersPerSecond: number;
  loopMode: RouteLoopMode;
  totalDistanceMeters: number;
  isFreehand: boolean;
  targetDistanceMeters?: number | null;
  targetLaps?: number | null;
  createdAt: string;
}

export interface TrajectoryProgress {
  currentLocation: TargetLocation;
  traveledMeters: number;
  cumulativeTraveledMeters: number;
  totalDistanceMeters: number;
  targetTotalDistanceMeters: number | null;
  targetLaps: number | null;
  progress: number;
  currentSpeedMps: number;
  bearingDegrees: number;
  lapCount: number;
  isPaused: boolean;
  isBriefStopping: boolean;
  isWaitingForStartLock: boolean;
  isCompleted: boolean;
  isReversing: boolean;
}

export interface TrajectoryStep {
  location: TargetLocation;
  progress: TrajectoryProgress;
  didTeleportLap: boolean;
}

export interface RoutePlanningResult {
  points: RoutePoint[];
  totalDistanceMeters: number;
  usedRoadRouting: boolean;
  usedStraightFallback: boolean;
  isClosedCircuit: boolean;
}

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 单调时间（秒），用于驱动器推进 */
export function monotonicSeconds(): number {
  const perf = (globalThis as any).performance;
  if (perf && typeof perf.now === "function") return perf.now() / 1000;
  return Date.now() / 1000;
}

// ── 几何与格式化 ────────────────────────────────────────────────

export const RouteGeometry = {
  earthRadiusMeters: 6_371_000.0,
  mpsToKnots: 1.9438444924406,

  distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
    const rLat1 = (a.latitude * Math.PI) / 180;
    const rLat2 = (b.latitude * Math.PI) / 180;
    const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
    const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
    const sLat = Math.sin(dLat * 0.5);
    const sLon = Math.sin(dLon * 0.5);
    const h = sLat * sLat + Math.cos(rLat1) * Math.cos(rLat2) * sLon * sLon;
    return 2 * this.earthRadiusMeters * Math.asin(Math.min(1, Math.sqrt(Math.max(0, h))));
  },

  bearingDegrees(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
    const lat1 = (a.latitude * Math.PI) / 180;
    const lat2 = (b.latitude * Math.PI) / 180;
    const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
    const y = Math.sin(dLon) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
    const deg = (Math.atan2(y, x) * 180) / Math.PI;
    return (deg + 360) % 360;
  },

  turnAngleDegrees(b1: number, b2: number): number {
    const diff = Math.abs(b2 - b1) % 360;
    return diff > 180 ? 360 - diff : diff;
  },

  offset(latitude: number, longitude: number, meters: number, bearingDegrees: number): { latitude: number; longitude: number } {
    if (Math.abs(meters) <= 1e-6) return { latitude, longitude };
    const rad = (bearingDegrees * Math.PI) / 180;
    const dLat = (meters * Math.cos(rad)) / 111_320;
    const cosLat = Math.max(0.01, Math.cos((latitude * Math.PI) / 180));
    const dLon = (meters * Math.sin(rad)) / (111_320 * cosLat);
    let lon = longitude + dLon;
    if (lon > 180 || lon < -180) lon = ((((lon + 180) % 360) + 360) % 360) - 180;
    return { latitude: clamp(latitude + dLat, -90, 90), longitude: lon };
  },

  totalDistance(points: RoutePoint[]): number {
    let total = 0;
    for (let i = 0; i + 1 < points.length; i++) total += this.distanceMeters(points[i], points[i + 1]);
    return total;
  },

  samplePoint(points: RoutePoint[], t: number): RoutePoint | null {
    if (points.length === 0) return null;
    if (points.length < 2) return points[0];
    const c = clamp(t, 0, 1);
    if (c <= 0) return points[0];
    if (c >= 1) return points[points.length - 1];
    const total = this.totalDistance(points);
    if (total <= 1e-6) return points[0];
    const target = total * c;
    let acc = 0;
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i];
      const b = points[i + 1];
      const seg = this.distanceMeters(a, b);
      if (acc + seg >= target) {
        const f = seg > 1e-6 ? clamp((target - acc) / seg, 0, 1) : 0;
        return {
          latitude: a.latitude + (b.latitude - a.latitude) * f,
          longitude: a.longitude + (b.longitude - a.longitude) * f,
          altitude: a.altitude + (b.altitude - a.altitude) * f,
        };
      }
      acc += seg;
    }
    return points[points.length - 1];
  },

  formatHeading(degrees: number): string {
    if (!Number.isFinite(degrees)) return "N 000°";
    const norm = ((degrees % 360) + 360) % 360;
    const r = Math.round(norm) % 360;
    const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    const idx = Math.floor(((r + 22.5) / 45) % 8);
    return `${dirs[clamp(idx, 0, 7)]} ${String(r).padStart(3, "0")}°`;
  },

  formatDistance(meters: number): string {
    if (meters < 1000) return `${Math.max(0, meters).toFixed(0)} m`;
    return `${(meters / 1000).toFixed(2)} km`;
  },

  formatSpeedKmh(mps: number): string {
    return `${(Math.max(0, mps) * 3.6).toFixed(1)} km/h`;
  },

  formatPaceSeconds(secondsPerKm: number): string {
    const s = Math.max(1, Math.round(secondsPerKm));
    return `${Math.floor(s / 60)}'${String(s % 60).padStart(2, "0")}"/km`;
  },

  formatPacePerKm(mps: number): string | null {
    if (mps < 0.25) return null;
    return this.formatPaceSeconds(1000 / mps);
  },

  formatETA(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds <= 0) return "--";
    const total = Math.round(seconds);
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
    if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`;
    return `${s}s`;
  },
};

export function paceToMps(secondsPerKm: number): number {
  return 1000 / Math.max(1, secondsPerKm);
}

export function mpsToPace(mps: number): number {
  return 1000 / Math.max(0.05, mps);
}

// ── 贴路规划（Apple MapDirections + GCJ-02 + Open-Meteo 海拔） ──────────

function toDirectionsCoord(p: { latitude: number; longitude: number }, gcj: boolean) {
  if (gcj && CoordinateTransform.isInMainlandChina(p.latitude, p.longitude)) {
    return CoordinateTransform.wgs84ToGCJ02(p.latitude, p.longitude);
  }
  return { latitude: p.latitude, longitude: p.longitude };
}

function fromDirectionsCoord(p: { latitude: number; longitude: number }, gcj: boolean) {
  return gcj ? CoordinateTransform.gcj02ToWGS84(p.latitude, p.longitude) : { latitude: p.latitude, longitude: p.longitude };
}

async function calculateDirections(
  from: { latitude: number; longitude: number },
  to: { latitude: number; longitude: number },
  transportType: "walking" | "automobile",
): Promise<{ latitude: number; longitude: number }[] | null> {
  try {
    const api = (globalThis as any).MapDirections;
    if (!api || typeof api.calculate !== "function") return null;
    const resp = await api.calculate({
      source: { latitude: from.latitude, longitude: from.longitude },
      destination: { latitude: to.latitude, longitude: to.longitude },
      transportType,
      requestsAlternateRoutes: false,
    });
    const route = resp?.routes?.[0];
    const coords = route?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) return null;
    return coords;
  } catch {
    return null;
  }
}

async function routeSingleLeg(
  start: RouteWaypoint,
  end: RouteWaypoint,
  preset: RouteTransportPreset,
  gcj: boolean,
): Promise<{ points: RoutePoint[]; usedRoad: boolean }> {
  const straight = RouteGeometry.distanceMeters(start, end);
  if (straight < 5) return { points: [start, end].map(toRoutePoint), usedRoad: false };

  const attempts: ("walking" | "automobile")[] = [PRESETS[preset].directionsTransportType];
  if (preset === "cycling") attempts.push("automobile");
  else if ((preset === "walking" || preset === "running") && straight > 30_000) attempts.push("automobile");
  else if (preset === "driving") attempts.push("walking");

  const src = toDirectionsCoord(start, gcj);
  const dst = toDirectionsCoord(end, gcj);
  for (const t of attempts) {
    const coords = await calculateDirections(src, dst, t);
    if (coords && coords.length >= 2) {
      const denom = Math.max(1, coords.length - 1);
      return {
        points: coords.map((c, i) => {
          const w = fromDirectionsCoord(c, gcj);
          return {
            latitude: w.latitude,
            longitude: w.longitude,
            altitude: start.altitude + (end.altitude - start.altitude) * (i / denom),
          };
        }),
        usedRoad: true,
      };
    }
  }

  const steps = Math.max(2, Math.min(40, Math.ceil(straight / 25)));
  const fallback: RoutePoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    fallback.push({
      latitude: start.latitude + (end.latitude - start.latitude) * t,
      longitude: start.longitude + (end.longitude - start.longitude) * t,
      altitude: start.altitude + (end.altitude - start.altitude) * t,
    });
  }
  return { points: fallback, usedRoad: false };
}

function toRoutePoint(w: RoutePoint): RoutePoint {
  return { latitude: w.latitude, longitude: w.longitude, altitude: w.altitude };
}

/** 沿线最多 16 个采样点批量查询 Open-Meteo 海拔并线性插值到全部顶点 */
export async function enrichElevationProfile(points: RoutePoint[]): Promise<RoutePoint[]> {
  if (points.length < 2) return points;
  const sampleCount = Math.min(16, points.length);
  const idx: number[] = [];
  if (sampleCount === points.length) {
    for (let i = 0; i < points.length; i++) idx.push(i);
  } else {
    for (let i = 0; i < sampleCount; i++) {
      const k = Math.round((i * (points.length - 1)) / (sampleCount - 1));
      if (idx[idx.length - 1] !== k) idx.push(k);
    }
  }
  const lats = idx.map((i) => points[i].latitude.toFixed(5)).join(",");
  const lons = idx.map((i) => points[i].longitude.toFixed(5)).join(",");
  try {
    const resp = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`, {
      timeout: 4,
    } as RequestInit);
    if (!resp.ok) return points;
    const json = (await resp.json()) as { elevation?: number[] };
    const values = json.elevation;
    if (!Array.isArray(values) || values.length !== idx.length) return points;
    const alts = values.map((v) => clamp(Number(v), -500, 50_000));
    if (!alts.every(Number.isFinite)) return points;
    const out = points.map((p) => ({ ...p }));
    for (let s = 0; s + 1 < idx.length; s++) {
      const i0 = idx[s];
      const i1 = idx[s + 1];
      const span = Math.max(1, i1 - i0);
      for (let k = i0; k <= i1; k++) {
        const t = (k - i0) / span;
        out[k].altitude = Math.round((alts[s] + (alts[s + 1] - alts[s]) * t) * 10) / 10;
      }
    }
    return out;
  } catch {
    return points;
  }
}

/** 单点海拔查询（摇杆 / 定格用） */
export async function fetchElevation(lat: number, lon: number): Promise<number | null> {
  try {
    const resp = await fetch(
      `https://api.open-meteo.com/v1/elevation?latitude=${lat.toFixed(5)}&longitude=${lon.toFixed(5)}`,
      { timeout: 4 } as RequestInit,
    );
    if (!resp.ok) return null;
    const json = (await resp.json()) as { elevation?: number[] };
    const v = Number(json.elevation?.[0]);
    return Number.isFinite(v) ? clamp(v, -500, 50_000) : null;
  } catch {
    return null;
  }
}

export const RoadRoutePlanner = {
  async planRoute(options: {
    waypoints: RouteWaypoint[];
    preset: RouteTransportPreset;
    loopMode: RouteLoopMode;
    gcj02CorrectionEnabled: boolean;
    roadSnapping?: boolean;
    isCancelled?: () => boolean;
  }): Promise<RoutePlanningResult> {
    const { waypoints, preset, loopMode, gcj02CorrectionEnabled } = options;
    const cancelled = options.isCancelled ?? (() => false);
    if (waypoints.length < 2) {
      return {
        points: waypoints.map(toRoutePoint),
        totalDistanceMeters: 0,
        usedRoadRouting: false,
        usedStraightFallback: false,
        isClosedCircuit: false,
      };
    }

    const stops = [...waypoints];
    let isClosedCircuit = false;
    const gap = RouteGeometry.distanceMeters(waypoints[0], waypoints[waypoints.length - 1]);
    if (loopMode === "loop" && waypoints.length >= 3 && gap > 25) {
      stops.push(waypoints[0]);
      isClosedCircuit = true;
    } else if (loopMode === "loop" && gap <= 25) {
      isClosedCircuit = true;
    }

    let stitched: RoutePoint[] = [];
    let anyRoad = false;
    let anyFallback = false;
    for (let i = 0; i + 1 < stops.length; i++) {
      if (cancelled()) break;
      const leg =
        options.roadSnapping === false
          ? await routeSingleLegStraight(stops[i], stops[i + 1])
          : await routeSingleLeg(stops[i], stops[i + 1], preset, gcj02CorrectionEnabled);
      if (leg.usedRoad) anyRoad = true;
      else anyFallback = true;
      for (const p of leg.points) {
        const prev = stitched[stitched.length - 1];
        if (prev && RouteGeometry.distanceMeters(prev, p) < 0.5) continue;
        stitched.push(p);
      }
    }
    if (stitched.length < 2) {
      stitched = stops.map(toRoutePoint);
      anyFallback = true;
    }
    if (!cancelled()) stitched = await enrichElevationProfile(stitched);
    return {
      points: stitched,
      totalDistanceMeters: RouteGeometry.totalDistance(stitched),
      usedRoadRouting: anyRoad,
      usedStraightFallback: anyFallback,
      isClosedCircuit,
    };
  },
};

async function routeSingleLegStraight(start: RouteWaypoint, end: RouteWaypoint) {
  const straight = RouteGeometry.distanceMeters(start, end);
  const steps = Math.max(1, Math.min(40, Math.ceil(straight / 25)));
  const pts: RoutePoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push({
      latitude: start.latitude + (end.latitude - start.latitude) * t,
      longitude: start.longitude + (end.longitude - start.longitude) * t,
      altitude: start.altitude + (end.altitude - start.altitude) * t,
    });
  }
  return { points: pts, usedRoad: false };
}

// ── 手绘轨迹处理（简化移植 FreehandRouteProcessor：抽稀 + 平滑 + 自动闭合 + 均匀重采样） ──

export const FreehandRouteProcessor = {
  /**
   * 将手指在地图上描画的 WGS-84 点列处理为平滑可用轨迹。
   * 终点距起点 < closeThresholdMeters 时自动闭合成环。
   */
  processStroke(raw: RoutePoint[], closeThresholdMeters = 30): { points: RoutePoint[]; closed: boolean } | null {
    const dedup: RoutePoint[] = [];
    for (const p of raw) {
      const prev = dedup[dedup.length - 1];
      if (prev && RouteGeometry.distanceMeters(prev, p) < 1.5) continue;
      dedup.push(p);
    }
    if (dedup.length < 2) return null;
    const total = RouteGeometry.totalDistance(dedup);
    if (total < 8) return null;
    const closed =
      dedup.length >= 6 &&
      RouteGeometry.distanceMeters(dedup[0], dedup[dedup.length - 1]) <= Math.max(closeThresholdMeters, total * 0.04);

    let pts = douglasPeucker(dedup, 1.2);
    pts = resampleUniform(pts, 4, closed);
    pts = gaussianSmooth(pts, closed, 3);
    if (closed) {
      if (RouteGeometry.distanceMeters(pts[0], pts[pts.length - 1]) > 0.5) pts.push({ ...pts[0] });
    }
    return { points: pts, closed };
  },
};

function perpendicularMeters(p: RoutePoint, a: RoutePoint, b: RoutePoint): number {
  const cosLat = Math.cos((a.latitude * Math.PI) / 180);
  const ax = 0;
  const ay = 0;
  const bx = (b.longitude - a.longitude) * 111_320 * cosLat;
  const by = (b.latitude - a.latitude) * 111_320;
  const px = (p.longitude - a.longitude) * 111_320 * cosLat;
  const py = (p.latitude - a.latitude) * 111_320;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-9) return Math.hypot(px, py);
  const t = clamp((px * dx + py * dy) / len2, 0, 1);
  return Math.hypot(px - t * dx, py - t * dy);
}

function douglasPeucker(points: RoutePoint[], eps: number): RoutePoint[] {
  if (points.length < 3) return points;
  let maxD = 0;
  let idx = 0;
  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularMeters(points[i], points[0], points[points.length - 1]);
    if (d > maxD) {
      maxD = d;
      idx = i;
    }
  }
  if (maxD <= eps) return [points[0], points[points.length - 1]];
  const left = douglasPeucker(points.slice(0, idx + 1), eps);
  const right = douglasPeucker(points.slice(idx), eps);
  return [...left.slice(0, -1), ...right];
}

function resampleUniform(points: RoutePoint[], spacing: number, closed: boolean): RoutePoint[] {
  const ring = closed ? [...points, points[0]] : points;
  const total = RouteGeometry.totalDistance(ring);
  const n = Math.max(2, Math.min(1500, Math.round(total / spacing)));
  const out: RoutePoint[] = [];
  for (let i = 0; i <= n; i++) {
    const p = RouteGeometry.samplePoint(ring, i / n);
    if (p) out.push(p);
  }
  if (closed) out.pop();
  return out;
}

function gaussianSmooth(points: RoutePoint[], closed: boolean, passes: number): RoutePoint[] {
  const w = [0.06, 0.24, 0.4, 0.24, 0.06];
  let cur = points;
  const n = points.length;
  if (n < 5) return points;
  for (let pass = 0; pass < passes; pass++) {
    const next: RoutePoint[] = [];
    for (let i = 0; i < n; i++) {
      if (!closed && (i < 2 || i > n - 3)) {
        next.push(cur[i]);
        continue;
      }
      let lat = 0;
      let lon = 0;
      let alt = 0;
      for (let k = -2; k <= 2; k++) {
        const j = closed ? (i + k + n) % n : i + k;
        lat += cur[j].latitude * w[k + 2];
        lon += cur[j].longitude * w[k + 2];
        alt += cur[j].altitude * w[k + 2];
      }
      next.push({ latitude: lat, longitude: lon, altitude: alt });
    }
    cur = next;
  }
  return cur;
}

// ── 轨迹驱动器 ──────────────────────────────────────────────────

function nextBriefStopInterval(preset: RouteTransportPreset): number {
  switch (preset) {
    case "walking":
      return rand(220, 420);
    case "running":
      return rand(500, 950);
    case "cycling":
      return rand(650, 1300);
    default:
      return rand(700, 1600);
  }
}

function briefStopDuration(preset: RouteTransportPreset): number {
  switch (preset) {
    case "walking":
      return rand(4, 9);
    case "running":
      return rand(3, 7);
    case "cycling":
      return rand(5, 12);
    default:
      return rand(7, 16);
  }
}

export class TrajectoryDriver {
  private readonly points: RoutePoint[];
  private readonly segmentLengths: number[];
  private readonly cumulative: number[];
  private readonly segmentBearings: number[];
  private readonly vertexTurnAngles: number[];
  readonly totalDistanceMeters: number;
  private readonly isClosedCircuit: boolean;

  private preset: RouteTransportPreset;
  private baseSpeedMps: number;
  private loopMode: RouteLoopMode;
  private realisticMotionEnabled: boolean;
  private targetTotalDistanceMeters: number | null;
  private targetLaps: number | null;
  private briefStopsEnabled: boolean;
  private briefStopRemaining = 0;
  private nextBriefStopAt: number | null = null;
  private isPaused = false;
  private isWaitingForStartLock: boolean;
  private isCompleted = false;
  private isReversing = false;
  private lapCount = 1;

  private distanceAlongPath = 0;
  private cumulativeTraveled = 0;
  private currentSpeedMps = 0;
  private lastAdvanceTime: number | null = null;
  private elapsedMovingTime = 0;
  private paceRandomWalk = 0;
  private lateralOffsetMeters = 0;
  private altitudeNoiseMeters = 0;
  private lastEmitted: TargetLocation;

  /** 构造失败（点数不足 / 总长 < 0.5 m）时抛错，调用方用 `TrajectoryDriver.create` 获取 null */
  static create(opts: ConstructorParameters<typeof TrajectoryDriver>[0]): TrajectoryDriver | null {
    try {
      return new TrajectoryDriver(opts);
    } catch {
      return null;
    }
  }

  constructor(opts: {
    points: RoutePoint[];
    preset: RouteTransportPreset;
    speedMetersPerSecond: number;
    loopMode: RouteLoopMode;
    realisticMotionEnabled?: boolean;
    waitForStartLock?: boolean;
    initialProgress?: number;
    targetTotalDistanceMeters?: number | null;
    targetLaps?: number | null;
    briefStopsEnabled?: boolean;
  }) {
    const cleaned: RoutePoint[] = [];
    for (const p of opts.points) {
      const prev = cleaned[cleaned.length - 1];
      if (prev && RouteGeometry.distanceMeters(prev, p) < 0.25) continue;
      cleaned.push({ ...p });
    }
    if (cleaned.length < 2) throw new Error("route too short");
    const segCount = cleaned.length - 1;
    const lengths = new Array<number>(segCount).fill(0);
    const cumulative = new Array<number>(cleaned.length).fill(0);
    const bearings = new Array<number>(segCount).fill(0);
    let running = 0;
    for (let i = 0; i < segCount; i++) {
      const len = RouteGeometry.distanceMeters(cleaned[i], cleaned[i + 1]);
      lengths[i] = len;
      running += len;
      cumulative[i + 1] = running;
      bearings[i] = RouteGeometry.bearingDegrees(cleaned[i], cleaned[i + 1]);
    }
    if (running <= 0.5) throw new Error("route too short");

    const turns = new Array<number>(cleaned.length).fill(0);
    for (let i = 1; i < cleaned.length - 1; i++) {
      turns[i] = RouteGeometry.turnAngleDegrees(bearings[i - 1], bearings[i]);
    }
    const closed = RouteGeometry.distanceMeters(cleaned[0], cleaned[cleaned.length - 1]) <= 30;
    if (closed && bearings.length >= 2) {
      const wrap = RouteGeometry.turnAngleDegrees(bearings[bearings.length - 1], bearings[0]);
      turns[0] = wrap;
      turns[cleaned.length - 1] = wrap;
    }

    this.points = cleaned;
    this.segmentLengths = lengths;
    this.cumulative = cumulative;
    this.segmentBearings = bearings;
    this.vertexTurnAngles = turns;
    this.totalDistanceMeters = running;
    this.isClosedCircuit = closed;

    this.preset = opts.preset;
    this.baseSpeedMps = Math.max(0.3, opts.speedMetersPerSecond);
    this.loopMode = opts.loopMode;
    this.realisticMotionEnabled = opts.realisticMotionEnabled ?? true;
    const goal = opts.targetTotalDistanceMeters;
    this.targetTotalDistanceMeters = goal != null && goal >= 10 ? goal : null;
    const laps = opts.targetLaps;
    this.targetLaps = laps != null && laps >= 1 ? laps : null;
    this.briefStopsEnabled = opts.briefStopsEnabled ?? false;
    this.isWaitingForStartLock = opts.waitForStartLock ?? true;

    this.distanceAlongPath = clamp(opts.initialProgress ?? 0, 0, 0.95) * running;
    if (this.briefStopsEnabled) this.nextBriefStopAt = nextBriefStopInterval(this.preset);

    const s = this.sampleAt(this.distanceAlongPath, false);
    this.lastEmitted = { latitude: s.latitude, longitude: s.longitude, altitude: s.altitude, speedKnots: 0, courseDegrees: 0 };
  }

  get polyline(): RoutePoint[] {
    return this.points;
  }

  currentTargetLocation(): TargetLocation {
    return this.lastEmitted;
  }

  initialProgress(): TrajectoryProgress {
    const s = this.sampleAt(this.distanceAlongPath, this.isReversing);
    return this.makeProgress(this.lastEmitted, s.bearing);
  }

  isWaitingForLock(): boolean {
    return this.isWaitingForStartLock;
  }

  releaseStartLock(now = monotonicSeconds()): boolean {
    if (!this.isWaitingForStartLock) return false;
    this.isWaitingForStartLock = false;
    this.lastAdvanceTime = now;
    return true;
  }

  holdForRelock(): boolean {
    if (this.isCompleted) return false;
    const changed = !this.isWaitingForStartLock;
    this.isWaitingForStartLock = true;
    this.currentSpeedMps = 0;
    return changed;
  }

  setPaused(paused: boolean, now = monotonicSeconds()): void {
    this.isPaused = paused;
    if (!paused) this.lastAdvanceTime = now;
    else this.currentSpeedMps = 0;
  }

  get paused(): boolean {
    return this.isPaused;
  }

  setTargetSpeed(mps: number): void {
    this.baseSpeedMps = clamp(mps, 0.3, 50);
  }

  setPreset(p: RouteTransportPreset): void {
    this.preset = p;
  }

  setLoopMode(mode: RouteLoopMode): void {
    this.loopMode = mode;
    if (mode !== "once" && this.isCompleted) {
      const hitDist = this.targetTotalDistanceMeters != null && this.cumulativeTraveled >= this.targetTotalDistanceMeters;
      const hitLap = this.targetLaps != null && this.lapCount >= this.targetLaps;
      if (!hitDist && !hitLap) {
        this.isCompleted = false;
        this.lastAdvanceTime = monotonicSeconds();
      }
    }
  }

  setRealisticMotionEnabled(enabled: boolean): void {
    this.realisticMotionEnabled = enabled;
    if (!enabled) {
      this.lateralOffsetMeters = 0;
      this.altitudeNoiseMeters = 0;
      this.paceRandomWalk = 0;
    }
  }

  setBriefStopsEnabled(enabled: boolean): void {
    this.briefStopsEnabled = enabled;
    if (!enabled) {
      this.briefStopRemaining = 0;
      this.nextBriefStopAt = null;
    } else if (this.nextBriefStopAt == null) {
      this.nextBriefStopAt = this.cumulativeTraveled + nextBriefStopInterval(this.preset);
    }
  }

  private stationaryStep(stationaryJitter: boolean): TrajectoryStep {
    this.currentSpeedMps = 0;
    const s = this.sampleAt(this.distanceAlongPath, this.isReversing);
    let loc: TargetLocation = { latitude: s.latitude, longitude: s.longitude, altitude: s.altitude, speedKnots: 0, courseDegrees: 0 };
    if (stationaryJitter) loc = CoordinateTransform.applyMicroJitter(loc);
    this.lastEmitted = loc;
    return { location: loc, progress: this.makeProgress(loc, s.bearing), didTeleportLap: false };
  }

  advance(now: number, stationaryJitter: boolean): TrajectoryStep {
    const dt = this.lastAdvanceTime != null ? clamp(now - this.lastAdvanceTime, 0, 5) : 0;
    this.lastAdvanceTime = now;
    let didTeleportLap = false;

    if (this.isWaitingForStartLock || this.isPaused || this.isCompleted) return this.stationaryStep(stationaryJitter);

    if (this.briefStopRemaining > 0) {
      this.briefStopRemaining = Math.max(0, this.briefStopRemaining - dt);
      return this.stationaryStep(stationaryJitter);
    }

    const spec = PRESETS[this.preset];
    const targetSpeed = this.computeDesiredSpeed(dt);
    if (dt > 0) {
      const maxDelta = spec.maxAccelerationMps2 * dt;
      if (targetSpeed > this.currentSpeedMps) this.currentSpeedMps = Math.min(targetSpeed, this.currentSpeedMps + maxDelta);
      else this.currentSpeedMps = Math.max(targetSpeed, this.currentSpeedMps - maxDelta * 1.4);
      this.currentSpeedMps = Math.max(Math.min(this.baseSpeedMps, 0.35), this.currentSpeedMps);
      this.elapsedMovingTime += dt;
    } else if (this.currentSpeedMps <= 0) {
      this.currentSpeedMps = this.realisticMotionEnabled
        ? Math.min(this.baseSpeedMps, Math.max(0.4, this.baseSpeedMps * 0.35))
        : this.baseSpeedMps;
    }

    let stepMeters = this.currentSpeedMps * dt;
    let reachedGoal = false;
    if (this.targetTotalDistanceMeters != null) {
      const remaining = this.targetTotalDistanceMeters - this.cumulativeTraveled;
      if (remaining <= 0) {
        stepMeters = 0;
        reachedGoal = true;
      } else if (stepMeters >= remaining) {
        stepMeters = remaining;
        reachedGoal = true;
      }
    }

    if (stepMeters > 0) {
      let rem = stepMeters;
      let moved = 0;
      let iter = 0;
      while (rem > 1e-9 && !this.isCompleted && iter < 64) {
        iter++;
        if (!this.isReversing) {
          const toEnd = Math.max(0, this.totalDistanceMeters - this.distanceAlongPath);
          if (rem < toEnd) {
            this.distanceAlongPath += rem;
            moved += rem;
            rem = 0;
          } else {
            moved += toEnd;
            rem -= toEnd;
            if (this.loopMode === "once") {
              this.distanceAlongPath = this.totalDistanceMeters;
              this.currentSpeedMps = 0;
              this.isCompleted = true;
              rem = 0;
            } else if (this.loopMode === "roundTrip") {
              this.distanceAlongPath = this.totalDistanceMeters;
              this.isReversing = true;
              this.currentSpeedMps *= 0.45;
            } else if (this.targetLaps != null && this.lapCount >= this.targetLaps) {
              this.distanceAlongPath = this.totalDistanceMeters;
              this.currentSpeedMps = 0;
              this.isCompleted = true;
              rem = 0;
            } else {
              this.distanceAlongPath = 0;
              this.lapCount += 1;
              if (!this.isClosedCircuit) {
                didTeleportLap = true;
                this.currentSpeedMps *= 0.5;
              }
            }
          }
        } else {
          const toStart = Math.max(0, this.distanceAlongPath);
          if (rem < toStart) {
            this.distanceAlongPath -= rem;
            moved += rem;
            rem = 0;
          } else {
            moved += toStart;
            rem -= toStart;
            if (this.loopMode === "once" || (this.targetLaps != null && this.lapCount >= this.targetLaps)) {
              this.distanceAlongPath = 0;
              this.isReversing = false;
              this.currentSpeedMps = 0;
              this.isCompleted = true;
              rem = 0;
            } else {
              this.distanceAlongPath = 0;
              this.isReversing = false;
              this.lapCount += 1;
              this.currentSpeedMps *= 0.45;
            }
          }
        }
      }
      this.cumulativeTraveled += moved;
    }

    const movementSpeed = this.currentSpeedMps;
    if (reachedGoal) {
      this.currentSpeedMps = 0;
      this.isCompleted = true;
    } else if (this.briefStopsEnabled && !this.isCompleted && this.nextBriefStopAt != null && this.cumulativeTraveled >= this.nextBriefStopAt) {
      this.briefStopRemaining = briefStopDuration(this.preset);
      this.nextBriefStopAt = this.cumulativeTraveled + nextBriefStopInterval(this.preset);
      this.currentSpeedMps = 0;
    }

    const prev = this.lastEmitted;
    const s = this.sampleAt(this.distanceAlongPath, this.isReversing);
    let lat = s.latitude;
    let lon = s.longitude;
    let alt = s.altitude;

    if (this.realisticMotionEnabled && !this.isCompleted) {
      const calm = this.upcomingTurnSpeedFactor(12);
      const maxDrift = spec.lateralDriftMeters * calm;
      const stepDrift = rand(-0.14, 0.14) * clamp(dt, 0.4, 1.5) * calm;
      this.lateralOffsetMeters = clamp(this.lateralOffsetMeters * 0.86 + stepDrift, -maxDrift, maxDrift);
      const drifted = RouteGeometry.offset(lat, lon, this.lateralOffsetMeters, (s.bearing + 90) % 360);
      lat = drifted.latitude;
      lon = drifted.longitude;
      this.altitudeNoiseMeters = clamp(this.altitudeNoiseMeters * 0.85 + rand(-0.1, 0.1), -0.35, 0.35);
      alt = clamp(alt + this.altitudeNoiseMeters, -500, 50_000);
    }

    // GPRMC 航向 / 速度取自实际位移（prev → cur），保证 GGA 位置与 RMC 速度矢量运动学一致
    const cur = { latitude: lat, longitude: lon };
    const stepDist = RouteGeometry.distanceMeters(prev, cur);
    const useDisp = !this.isCompleted && !didTeleportLap && dt > 0.05 && stepDist >= 0.25;
    let emittedSpeed: number;
    let emittedCourse: number;
    if (this.isCompleted) {
      emittedSpeed = 0;
      emittedCourse = 0;
    } else if (useDisp) {
      emittedCourse = RouteGeometry.bearingDegrees(prev, cur);
      const chord = stepDist / dt;
      const ref = Math.max(this.currentSpeedMps, movementSpeed);
      const lower = Math.max(0.2, ref * 0.75);
      const upper = Math.max(lower, Math.min(this.baseSpeedMps * 1.35, ref * 1.25));
      emittedSpeed = clamp(chord, lower, upper);
    } else {
      emittedSpeed = this.currentSpeedMps;
      emittedCourse = this.currentSpeedMps * RouteGeometry.mpsToKnots < 0.05 ? 0 : s.bearing;
    }

    const loc: TargetLocation = {
      latitude: lat,
      longitude: lon,
      altitude: alt,
      speedKnots: emittedSpeed * RouteGeometry.mpsToKnots,
      courseDegrees: emittedCourse,
    };
    this.lastEmitted = loc;
    return {
      location: loc,
      progress: this.makeProgress(loc, useDisp ? emittedCourse : s.bearing),
      didTeleportLap,
    };
  }

  private computeDesiredSpeed(dt: number): number {
    if (!this.realisticMotionEnabled) return this.baseSpeedMps;
    const spec = PRESETS[this.preset];
    const variance = spec.paceVarianceFraction;
    if (dt > 0) {
      const walk = rand(-0.025, 0.025) * clamp(dt, 0.2, 2);
      this.paceRandomWalk = clamp(this.paceRandomWalk * 0.92 + walk, -variance * 0.6, variance * 0.6);
    }
    const harmonic =
      (Math.sin(this.elapsedMovingTime * 0.21) * 0.6 + Math.sin(this.elapsedMovingTime * 0.073 + 1.3) * 0.4) * variance * 0.55;
    let factor = 1 + harmonic + this.paceRandomWalk;
    factor *= this.upcomingTurnSpeedFactor(clamp(this.baseSpeedMps * 3, 8, 45));

    let remainingToStop = this.isReversing ? this.distanceAlongPath : this.totalDistanceMeters - this.distanceAlongPath;
    let brake = this.loopMode === "once" || this.loopMode === "roundTrip" || !this.isClosedCircuit;
    if (this.targetLaps != null && this.lapCount >= this.targetLaps) brake = true;
    if (this.targetTotalDistanceMeters != null) {
      const remGoal = Math.max(0, this.targetTotalDistanceMeters - this.cumulativeTraveled);
      if (!brake || remGoal < remainingToStop) {
        remainingToStop = remGoal;
        brake = true;
      }
    }
    const zone = clamp(this.baseSpeedMps * 2.5, 6, 30);
    if (brake && remainingToStop < zone) {
      const ratio = clamp(remainingToStop / zone, 0, 1);
      factor = Math.min(factor, 0.35 + 0.65 * Math.sqrt(ratio));
    }
    return Math.max(0.35, this.baseSpeedMps * factor);
  }

  private upcomingTurnSpeedFactor(lookAhead: number): number {
    const floor = PRESETS[this.preset].sharpTurnSpeedFactor;
    let minFactor = 1;
    const n = this.points.length;
    const turnMult = (angle: number, distAhead: number) => {
      const proximity = 1 - Math.max(0, distAhead) / lookAhead;
      const severity = Math.min(1, (angle - 18) / 77);
      return 1 - (1 - floor) * severity * (0.45 + 0.55 * proximity);
    };
    if (!this.isReversing) {
      const windowEnd = this.distanceAlongPath + lookAhead;
      for (let i = 1; i < n - 1; i++) {
        const d = this.cumulative[i];
        if (d < this.distanceAlongPath - 3) continue;
        if (d > windowEnd) break;
        const a = this.vertexTurnAngles[i];
        if (a <= 18) continue;
        minFactor = Math.min(minFactor, turnMult(a, d - this.distanceAlongPath));
      }
      if (this.loopMode === "loop" && this.isClosedCircuit && windowEnd > this.totalDistanceMeters) {
        const overflow = windowEnd - this.totalDistanceMeters;
        for (let i = 0; i < n - 1; i++) {
          const d = this.cumulative[i];
          if (d > overflow) break;
          const a = this.vertexTurnAngles[i];
          if (a <= 18) continue;
          minFactor = Math.min(minFactor, turnMult(a, this.totalDistanceMeters - this.distanceAlongPath + d));
        }
      }
    } else {
      const windowStart = this.distanceAlongPath - lookAhead;
      for (let i = n - 2; i >= 1; i--) {
        const d = this.cumulative[i];
        if (d > this.distanceAlongPath + 3) continue;
        if (d < windowStart) break;
        const a = this.vertexTurnAngles[i];
        if (a <= 18) continue;
        minFactor = Math.min(minFactor, turnMult(a, this.distanceAlongPath - d));
      }
    }
    return minFactor;
  }

  private sampleAt(distance: number, reversing: boolean) {
    const c = clamp(distance, 0, this.totalDistanceMeters);
    let lo = 0;
    let hi = this.segmentLengths.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cumulative[mid] <= c) lo = mid;
      else hi = mid - 1;
    }
    const seg = clamp(lo, 0, this.segmentLengths.length - 1);
    const len = this.segmentLengths[seg];
    const t = len > 1e-6 ? clamp((c - this.cumulative[seg]) / len, 0, 1) : 0;
    const a = this.points[seg];
    const b = this.points[seg + 1];
    const fwd = this.segmentBearings[seg];
    return {
      latitude: a.latitude + (b.latitude - a.latitude) * t,
      longitude: a.longitude + (b.longitude - a.longitude) * t,
      altitude: a.altitude + (b.altitude - a.altitude) * t,
      bearing: reversing ? (fwd + 180) % 360 : fwd,
    };
  }

  private makeProgress(location: TargetLocation, bearing: number): TrajectoryProgress {
    let ratio: number;
    const total = this.totalDistanceMeters;
    const legFrac = total > 0 ? clamp(this.distanceAlongPath / total, 0, 1) : 0;
    if (this.targetTotalDistanceMeters != null && this.targetTotalDistanceMeters > 0) {
      ratio = clamp(this.cumulativeTraveled / this.targetTotalDistanceMeters, 0, 1);
    } else if (this.targetLaps != null && this.targetLaps > 0 && this.loopMode !== "once") {
      const lapFrac =
        this.loopMode === "roundTrip" ? (this.isReversing ? 0.5 + 0.5 * (1 - legFrac) : 0.5 * legFrac) : legFrac;
      ratio = this.isCompleted ? 1 : clamp((Math.max(0, this.lapCount - 1) + lapFrac) / this.targetLaps, 0, 1);
    } else {
      ratio = legFrac;
    }
    return {
      currentLocation: location,
      traveledMeters: this.distanceAlongPath,
      cumulativeTraveledMeters: this.cumulativeTraveled,
      totalDistanceMeters: total,
      targetTotalDistanceMeters: this.targetTotalDistanceMeters,
      targetLaps: this.targetLaps,
      progress: ratio,
      currentSpeedMps: this.currentSpeedMps,
      bearingDegrees: bearing,
      lapCount: this.lapCount,
      isPaused: this.isPaused,
      isBriefStopping: this.briefStopRemaining > 0,
      isWaitingForStartLock: this.isWaitingForStartLock,
      isCompleted: this.isCompleted,
      isReversing: this.isReversing,
    };
  }
}
