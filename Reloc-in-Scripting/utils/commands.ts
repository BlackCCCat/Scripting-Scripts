/**
 * 快捷指令命令（对应上游 RelocAppIntents.swift 的 4 个动作）
 *
 * 在「快捷指令」里用「运行脚本」动作调用本脚本，输入文本或字典：
 *   · 开始定位到收藏     {"action":"favorite","name":"家"}      或文本  fav:家
 *   · 开始模拟收藏路线   {"action":"route","name":"晨跑"}       或文本  route:晨跑
 *   · 开始定位到坐标     {"action":"coord","lat":31.23,"lon":121.47,"alt":10,"name":"外滩","gcj02":false}
 *                        或文本  coord:31.23,121.47[,海拔[,名称]]（gcj:… 表示高德/GCJ-02 坐标）
 *   · 停止模拟           {"action":"stop"}                      或文本  stop
 * 其它输入（地图分享链接 / 纯坐标文本）仍按「共享位置」处理。
 */
export type RelocCommand =
  | { kind: "favorite"; query: string }
  | { kind: "route"; query: string }
  | { kind: "coord"; latitude: number; longitude: number; altitude?: number; name?: string; gcj02: boolean }
  | { kind: "stop" };

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number.parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function fromObject(o: Record<string, any>): RelocCommand | null {
  const action = String(o.action ?? o.type ?? "").trim().toLowerCase();
  switch (action) {
    case "stop":
      return { kind: "stop" };
    case "favorite":
    case "fav": {
      const q = String(o.name ?? o.query ?? o.favorite ?? "").trim();
      return q ? { kind: "favorite", query: q } : null;
    }
    case "route": {
      const q = String(o.name ?? o.query ?? o.route ?? "").trim();
      return q ? { kind: "route", query: q } : null;
    }
    case "coord":
    case "coordinate":
    case "start": {
      const lat = num(o.lat ?? o.latitude);
      const lon = num(o.lon ?? o.lng ?? o.longitude);
      if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
      const alt = num(o.alt ?? o.altitude);
      return {
        kind: "coord",
        latitude: lat,
        longitude: lon,
        altitude: alt ?? undefined,
        name: o.name ? String(o.name) : undefined,
        gcj02: Boolean(o.gcj02 ?? o.isGcj02 ?? false),
      };
    }
    default:
      return null;
  }
}

export function parseRelocCommand(input: unknown): RelocCommand | null {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    return fromObject(input as Record<string, any>);
  }
  const text = typeof input === "string" ? input.trim() : "";
  if (!text) return null;
  if (text.startsWith("{")) {
    try {
      return fromObject(JSON.parse(text));
    } catch {
      return null;
    }
  }
  const lower = text.toLowerCase();
  if (lower === "stop" || text === "停止") return { kind: "stop" };
  const m = text.match(/^(fav|favorite|route|coord|gcj|gcj02)\s*[:：]\s*([\s\S]+)$/i);
  if (!m) return null;
  const key = m[1].toLowerCase();
  const rest = m[2].trim();
  if (key === "fav" || key === "favorite") return { kind: "favorite", query: rest };
  if (key === "route") return { kind: "route", query: rest };
  const parts = rest.split(/[,，]/).map((s) => s.trim());
  const lat = num(parts[0]);
  const lon = num(parts[1]);
  if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  return {
    kind: "coord",
    latitude: lat,
    longitude: lon,
    altitude: num(parts[2]) ?? undefined,
    name: parts.slice(3).join(",") || undefined,
    gcj02: key !== "coord",
  };
}

/** 按名称匹配：先精确（忽略大小写），再包含；id 也可。 */
export function findByName<T extends { id: string; name: string }>(list: T[], query: string): T | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  return (
    list.find((x) => x.id === query.trim()) ??
    list.find((x) => x.name.trim().toLowerCase() === q) ??
    list.find((x) => x.name.toLowerCase().includes(q)) ??
    null
  );
}
