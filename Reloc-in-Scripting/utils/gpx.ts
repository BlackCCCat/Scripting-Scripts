/**
 * GPX 1.0 / 1.1 导入导出（移植自 Reukix/Reloc v1.0.6 `GPXCodec.swift` 的核心能力）
 * - 导入：优先 trk/trkseg/trkpt，其次 rte/rtept，最后 wpt；读取 ele 海拔
 * - 导出：GPX 1.1，带 metadata、途经点 wpt 与完整 trk
 */
import type { RoutePoint, RouteWaypoint, SavedRoute } from "../core/trajectory";
import { RouteGeometry } from "../core/trajectory";

import { t } from "../utils/tr";
export interface GPXImportResult {
  name: string;
  points: RoutePoint[];
  waypoints: RouteWaypoint[];
  /** true = 来自 trk/rte 的连续轨迹，可直接作为已规划路线 */
  isTrack: boolean;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function attr(tag: string, name: string): number | null {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, "i"));
  if (!m) return null;
  const v = parseFloat(m[1]);
  return Number.isFinite(v) ? v : null;
}

function parsePoints(xml: string, element: string, defaultAlt: number): { pt: RoutePoint; name: string }[] {
  const out: { pt: RoutePoint; name: string }[] = [];
  const re = new RegExp(`<(?:\\w+:)?${element}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${element}>)`, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const lat = attr(m[1], "lat");
    const lon = attr(m[1], "lon");
    if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    const body = m[2] ?? "";
    const eleM = body.match(/<(?:\w+:)?ele>\s*([-\d.eE+]+)\s*</i);
    const nameM = body.match(/<(?:\w+:)?name>([\s\S]*?)</i);
    const ele = eleM ? parseFloat(eleM[1]) : NaN;
    out.push({
      pt: { latitude: lat, longitude: lon, altitude: Number.isFinite(ele) ? ele : defaultAlt },
      name: nameM ? decodeEntities(nameM[1].trim()) : "",
    });
  }
  return out;
}

export function parseGPX(xml: string, defaultAlt = 10): GPXImportResult {
  const nameM =
    xml.match(/<(?:\w+:)?metadata>[\s\S]*?<(?:\w+:)?name>([\s\S]*?)</i) ??
    xml.match(/<(?:\w+:)?trk>[\s\S]*?<(?:\w+:)?name>([\s\S]*?)</i) ??
    xml.match(/<(?:\w+:)?rte>[\s\S]*?<(?:\w+:)?name>([\s\S]*?)</i);
  const name = nameM ? decodeEntities(nameM[1].trim()) : t("导入的 GPX 路线");

  const trk = parsePoints(xml, "trkpt", defaultAlt);
  const rte = trk.length >= 2 ? [] : parsePoints(xml, "rtept", defaultAlt);
  const wpt = parsePoints(xml, "wpt", defaultAlt);

  const trackSource = trk.length >= 2 ? trk : rte;
  const waypoints: RouteWaypoint[] = (wpt.length >= 2 ? wpt : []).map((w, i) => ({
    id: `gpx-${i}-${Math.random().toString(36).slice(2, 6)}`,
    name: w.name || t("途经点 {0}", i + 1),
    ...w.pt,
  }));

  if (trackSource.length >= 2) {
    const points = trackSource.map((t) => t.pt);
    const ends =
      waypoints.length >= 2
        ? waypoints
        : [points[0], points[points.length - 1]].map((p, i) => ({
            id: `gpx-end-${i}`,
            name: i === 0 ? t("起点") : t("终点"),
            ...p,
          }));
    return { name, points, waypoints: ends, isTrack: true };
  }
  if (waypoints.length >= 2) {
    return { name, points: waypoints.map((w) => ({ ...w })), waypoints, isTrack: false };
  }
  throw new Error(t("GPX 中没有可用的轨迹点（trkpt / rtept / wpt 至少需要 2 个）"));
}

export function buildGPX(route: Pick<SavedRoute, "name" | "points" | "waypoints">): string {
  const now = new Date().toISOString();
  const name = escapeXml(route.name || "Reloc Route");
  const wpts = route.waypoints
    .map(
      (w) =>
        `  <wpt lat="${w.latitude.toFixed(7)}" lon="${w.longitude.toFixed(7)}"><ele>${w.altitude.toFixed(1)}</ele><name>${escapeXml(w.name)}</name></wpt>`,
    )
    .join("\n");
  const trkpts = route.points
    .map(
      (p) =>
        `      <trkpt lat="${p.latitude.toFixed(7)}" lon="${p.longitude.toFixed(7)}"><ele>${p.altitude.toFixed(1)}</ele></trkpt>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Reloc in Scripting" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${name}</name><time>${now}</time></metadata>
${wpts}
  <trk>
    <name>${name}</name>
    <trkseg>
${trkpts}
    </trkseg>
  </trk>
</gpx>
`;
}

export function describeImported(result: GPXImportResult): string {
  return t("{0} · {1} · {2} 点", result.name, RouteGeometry.formatDistance(RouteGeometry.totalDistance(result.points)), result.points.length);
}
