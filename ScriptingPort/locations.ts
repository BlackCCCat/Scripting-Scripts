import { isCoordinate, type Point } from "./teleport"

const coordinatePattern = /(?<![\d.+-])([+-]?\d{1,3}(?:\.\d+)?)\s*[,，]\s*([+-]?\d{1,3}(?:\.\d+)?)(?![\d.])/
const shortMaps = new Set(["maps.app.goo.gl", "goo.gl", "amap.com", "surl.amap.com", "j.map.baidu.com", "maps.apple.com"])

export function samePoint(a: Point, b: Point): boolean {
  return Math.abs(a.latitude - b.latitude) < 0.000001 && Math.abs(a.longitude - b.longitude) < 0.000001
}

export function formatPoint(point: Point): string {
  return `${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)}`
}

export function pointTitle(point: Point): string {
  return point.name?.trim() || point.address?.trim() || formatPoint(point)
}

// Match Teleport's map coordinate convention while keeping original GPS coordinates for the CLI.
export function fromGPS(latitude: number, longitude: number, name?: string): Point {
  const gps = { latitude, longitude }
  if (latitude < 18 || latitude > 54.5 || longitude < 73.5 || longitude > 135.1) {
    return { ...gps, name, gps }
  }
  const x = longitude - 105
  const y = latitude - 35
  const pi = Math.PI
  const sin = Math.sin
  const common = (20 * sin(6 * x * pi) + 20 * sin(2 * x * pi)) * 2 / 3
  const lat = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
    + common + (20 * sin(y * pi) + 40 * sin(y * pi / 3) + 160 * sin(y * pi / 12) + 320 * sin(y * pi / 30)) * 2 / 3
  const lng = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
    + common + (20 * sin(x * pi) + 40 * sin(x * pi / 3) + 150 * sin(x * pi / 12) + 300 * sin(x * pi / 30)) * 2 / 3
  const eccentricity = 0.00669342162296594323
  const radius = 6378245
  const radians = latitude * pi / 180
  const factor = 1 - eccentricity * sin(radians) ** 2
  const root = Math.sqrt(factor)
  return {
    latitude: latitude + lat * 180 / (radius * (1 - eccentricity) / (factor * root) * pi),
    longitude: longitude + lng * 180 / (radius / root * Math.cos(radians) * pi),
    name, gps,
  }
}

function bd09(latitude: number, longitude: number, name?: string): Point {
  const x = longitude - 0.0065
  const y = latitude - 0.006
  const factor = Math.PI * 3000 / 180
  const length = Math.hypot(x, y) - 0.00002 * Math.sin(y * factor)
  const angle = Math.atan2(y, x) - 0.000003 * Math.cos(x * factor)
  return { latitude: length * Math.sin(angle), longitude: length * Math.cos(angle), name }
}

function findURL(text: string): URL | undefined {
  const value = text.match(/https?:\/\/[^\s<>，。】」]+/i)?.[0]
  if (value) {
    try { return new URL(value) } catch {}
  }
}

function isMapHost(host: string) {
  return host === "maps.apple.com" || host === "maps.app.goo.gl" || host === "goo.gl"
    || /^(?:(?:www|maps)\.)?google\.(?:com|cn|com\.[a-z]{2}|[a-z]{2})$/i.test(host)
    || /(?:^|\.)amap\.com$/.test(host) || /(?:^|\.)map\.baidu\.com$/.test(host)
}

export function parsePoint(text: string): Point | undefined {
  const url = findURL(text)
  const params = url?.searchParams
  const host = url?.hostname ?? ""
  if (url && !isMapHost(host)) return
  const amap = /(?:^|\.)amap\.com$/.test(host)
  const baidu = /(?:^|\.)map\.baidu\.com$/.test(host)
  const google = /(^|\.)google\./.test(host)
  const googlePin = google ? url?.href.match(/!3d([+-]?[\d.]+)!4d([+-]?[\d.]+)/) : undefined
  const lngLat = params?.get("lnglat") || (amap ? params?.get("position") || params?.get("center") : null)
  const raw = params ? [
    params.get("coordinate"), params.get("ll"), params.get("sll"), params.get("query"),
    params.get("destination"), params.get("daddr"), params.get("latlng"), lngLat,
    params.get("location"), amap ? params.get("p")?.split(",").slice(1).join(",") : null,
    googlePin ? `${googlePin[1]},${googlePin[2]}` : null,
    params.get("q"), url?.pathname.match(/@([^/]+)/)?.[1], params.get("center"),
  ].find(value => value && coordinatePattern.test(value)) : text
  const match = raw?.match(coordinatePattern)
  if (!match) return
  const reversed = !!lngLat && raw === lngLat
  const latitude = Number(reversed ? match[2] : match[1])
  const longitude = Number(reversed ? match[1] : match[2])
  const q = params?.get("q")
  const name = params?.get("name") || params?.get("title") || (q && !coordinatePattern.test(q) ? q : undefined)
    || (amap ? raw?.replace(match[0], "").split(",").find(part => part.trim()) : undefined)
  const point = { latitude, longitude, name }
  if (!isCoordinate(point)) return
  const datum = params?.get("datum") || params?.get("coord_type") || params?.get("coordsys") || ""
  if (/wgs.?84/i.test(datum) || /^geo:/i.test(text) || google) return fromGPS(latitude, longitude, name)
  if (baidu && !/gcj/i.test(datum)) return bd09(latitude, longitude, name)
  return point
}

export async function importPoint(input: string): Promise<Point> {
  let text = input.trim()
  if (!text) throw new Error("请粘贴地图链接或经纬度。")
  for (let step = 0; step < 4; step++) {
    const point = parsePoint(text)
    if (point) return point
    const url = findURL(text)
    if (!url || url.protocol !== "https:" || !isMapHost(url.hostname)) break
    const query = url.searchParams.get("q") || url.searchParams.get("query") || url.searchParams.get("name")
    if (query) {
      const [item] = await MapSearch.locate({ query })
      if (item) return { latitude: item.coordinate.latitude, longitude: item.coordinate.longitude,
        name: item.name ?? query, address: item.formattedAddress ?? undefined }
    }
    if (!shortMaps.has(url.hostname)) break
    let redirect = ""
    await fetch(url.href, { method: "HEAD", timeout: 5, handleRedirect: async request => {
      redirect = request.url
      return null
    } })
    if (!redirect) break
    text = redirect
  }
  throw new Error("链接里没有可识别的地点。请共享带经纬度的地图位置，或手动输入坐标。")
}

export function sharingURL(point: Point): string {
  return "https://maps.apple.com/?ll=" + encodeURIComponent(formatPoint(point).replace(" ", ""))
    + "&q=" + encodeURIComponent(pointTitle(point))
}

export interface Favorite extends Point {
  id: string
}

const favoritesKey = "scriptingPort.map.favorites.v1"
const recentsKey = "scriptingPort.map.recents.v1"

export function loadFavorites(): Favorite[] { return Storage.get<Favorite[]>(favoritesKey) ?? [] }
export function loadRecents(): Point[] { return Storage.get<Point[]>(recentsKey) ?? [] }

export function storeFavorites(points: Favorite[]) {
  if (!Storage.set(favoritesKey, points)) throw new Error("收藏保存失败。")
}

export function addRecent(point: Point) {
  Storage.set(recentsKey, [point, ...loadRecents().filter(item => !samePoint(point, item))].slice(0, 20))
}
