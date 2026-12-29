// 起终点、搜索结果和收藏都用地图坐标。设备定位只在读入时转换一次。
import type { Coordinate } from "../types";
import { fromDeviceCoordinate } from "../utils/coords";
import { distanceBetween } from "./geo";
import { withTimeout } from "./stream";
import { debugLog } from "./debug";
import { modeInfo, type MovementMode } from "./movement";

export interface RoutePoint extends Coordinate {
  name: string;
}
export type Endpoint = "start" | "end";
export interface RouteDraft {
  // null 分别表示打开面板时的当前位置和主地图选点。手动选定后固定。
  start: RoutePoint | null;
  end: RoutePoint | null;
  kind: "road" | "direct";
}

interface RouteLine {
  name?: string;
  coordinates: Coordinate[];
  distance: number;
}

export interface RoutePreview {
  lines: RouteLine[];
  index: number;
  // 仅道路方案带起终点和交通方式的匹配键。
  roadKey?: string;
}

/** 直线、手绘与 GPX 共用单条折线预览。 */
export function pathPreview(coordinates: Coordinate[], distance = 0): RoutePreview {
  return { lines: [{ coordinates, distance }], index: 0 };
}

export function point(coord: Coordinate, name: string): RoutePoint {
  return { latitude: coord.latitude, longitude: coord.longitude, name };
}

export function validPoint(p: Coordinate) {
  return Number.isFinite(p.latitude) && Math.abs(p.latitude) <= 90 &&
    Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180;
}

export function routeDistance(start: Coordinate | null, end: Coordinate | null) {
  if (!start || !end || !validPoint(start) || !validPoint(end)) return null;
  const metres = distanceBetween(start, end);
  return Number.isFinite(metres) ? metres : null;
}

export function distanceText(metres: number) {
  if (metres > 0 && metres < 1) return "不足 1 米";
  return metres < 1000 ? `${Math.round(metres)} 米` : `${(metres / 1000).toFixed(2)} km`;
}

export function roadKey(start: Coordinate, end: Coordinate, mode: MovementMode) {
  return [modeInfo(mode).transportType, start.latitude, start.longitude, end.latitude, end.longitude].join("/");
}

function coordinate(p: Coordinate): Coordinate {
  return { latitude: p.latitude, longitude: p.longitude };
}

export function endpoints(start: Coordinate | null, end: Coordinate | null) {
  if (!start || !end) throw new Error(!start ? "请先选择起点。" : "请先选择终点。");
  const distance = routeDistance(start, end);
  if (distance === null) throw new Error("坐标无效，请重新选择起点和终点。");
  if (distance < 1) throw new Error("起点和终点重合或相距不足 1 米，请换一个位置。");
  return { source: coordinate(start), destination: coordinate(end), distance };
}

export async function currentPoint(): Promise<RoutePoint> {
  const gps = await withTimeout(Location.requestCurrent({ forceRequest: true }), 12000, "定位起点超时");
  if (!gps || !validPoint(gps)) throw new Error("未能获取当前位置");
  return point(fromDeviceCoordinate(gps.latitude, gps.longitude), "当前真实位置");
}

function directionsError(error: unknown, mode: MovementMode, distance: number) {
  const raw = error instanceof Error ? error.message : String(error);
  const walking = modeInfo(mode).transportType === "walking";
  const type = walking ? "步行" : "驾车";
  const context = `直线距离 ${distanceText(distance)}，按${type}路线规划。`;
  const advice = walking && distance > 50000
    ? "距离较远，建议改用驾车，或选择更近的起终点。"
    : "请把起终点移到可通行的道路附近，或更换出行方式。";
  if (/timeout|timed out|超时/i.test(raw)) return `路线规划超时。${context}${advice}`;
  if (/network|offline|internet|网络|联网/i.test(raw)) return `地图服务连接失败，请检查网络后重试。${context}`;
  if (/throttl|too many|频繁/i.test(raw)) return "路线请求过于频繁，请稍后再试。";
  if (/direction[s]?\s*(?:not\s*(?:available|found)|unavailable)|no route|找不到|不可用|无可用|未找到/i.test(raw)) {
    return `地图未找到可用的${type}路线，直线距离 ${distanceText(distance)}。${advice}`;
  }
  return `地图服务未能完成规划。${context}请稍后重试，或在系统地图检查这两个位置。`;
}

export async function planRoad(start: Coordinate, end: Coordinate, mode: MovementMode): Promise<RoutePreview> {
  const { source, destination, distance } = endpoints(start, end);
  const transportType = modeInfo(mode).transportType;
  debugLog("route", `规划 ${transportType}，直线 ${distanceText(distance)}`);
  try {
    const result = await withTimeout(MapDirections.calculate({
      source, destination, transportType, requestsAlternateRoutes: true,
    }), 30000, "timeout");
    const lines = result.routes.filter(item =>
      item.coordinates.length >= 2 && item.coordinates.every(validPoint) &&
      item.coordinates.some(c => distanceBetween(item.coordinates[0], c) > 0)
    ).map(item => ({
      name: item.name,
      coordinates: item.coordinates.map(coordinate),
      distance: item.distance,
    }));
    if (!lines.length) throw new Error("no route");
    debugLog("route", `可用路线 ${lines.length} 条`);
    return { roadKey: roadKey(start, end, mode), lines, index: 0 };
  } catch (error) {
    debugLog("route", "规划失败", error instanceof Error ? error.message : String(error));
    throw new Error(directionsError(error, mode, distance) + " 也可切换到「直线移动」，无需道路规划。");
  }
}
