import { fromGPS } from "./locations"
import { isCoordinate, type Point } from "./teleport"

interface RestoreMarker {
  time: number
  simulated?: Point
}

const restoreKey = "scriptingPort.restore.fix.v1"
const cacheAge = 15_000
const restoreWindow = 60_000
const restoreSettlingTime = 3_500

export function markLocationRestored(simulated?: Point, time = Date.now()) {
  Storage.set(restoreKey, { time, simulated })
}

function distance(a: Point, b: Point): number {
  return 111_320 * Math.hypot(a.latitude - b.latitude,
    (a.longitude - b.longitude) * Math.cos(a.latitude * Math.PI / 180))
}

export function acceptableFix(fix: LocationInfo | null, now: number, restore?: RestoreMarker, maxAge = cacheAge): boolean {
  if (!fix || !isCoordinate(fix) || !Number.isFinite(fix.timestamp) ||
    fix.timestamp > now + 1_000 || now - fix.timestamp > maxAge) return false
  if (!restore) return true
  if (fix.timestamp < restore.time) return false
  if (!restore.simulated || fix.timestamp - restore.time >= restoreSettlingTime) return true
  return distance(fromGPS(fix.latitude, fix.longitude), restore.simulated) > 12
}

function deadline<T>(promise: Promise<T>, timeout: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([promise, new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback), timeout) })])
    .finally(() => clearTimeout(timer))
}

async function watchRestoredLocation(restore: RestoreMarker, timeout: number): Promise<LocationInfo | null> {
  if (typeof Location.startUpdatingLocation !== "function" || typeof Location.addLocationListener !== "function") return null
  let resolveFix: (fix: LocationInfo | null) => void = () => {}
  const pending = new Promise<LocationInfo | null>(resolve => { resolveFix = resolve })
  const listener = (fix: LocationInfo) => {
    if (acceptableFix(fix, Date.now(), restore)) resolveFix(fix)
  }
  Location.addLocationListener(listener)
  try {
    void Location.startUpdatingLocation().catch(() => resolveFix(null))
    return await deadline(pending, timeout, null)
  } catch {
    return null
  } finally {
    Location.removeLocationListener(listener)
    Location.stopUpdatingLocation()
  }
}

export async function updateCurrentLocation(onFix: (point: Point, recenter: boolean) => void, afterRestore = false) {
  const lastRestore = Storage.get<RestoreMarker>(restoreKey)
  const now = Date.now()
  const restore = lastRestore && lastRestore.time <= now && now - lastRestore.time < restoreWindow ? lastRestore : undefined
  const previousAccuracy = Location.accuracy
  let initial: Point | undefined
  if (!restore && !afterRestore) {
    const cached = await deadline<LocationInfo | null | undefined>(Location.requestCurrent(), 9_000, undefined)
    if (cached === undefined) throw new Error("系统尚未取得当前位置。请稍后重试。")
    if (cached && acceptableFix(cached, Date.now(), undefined, 30_000)) {
      initial = fromGPS(cached.latitude, cached.longitude, "当前位置")
      onFix(initial, true)
      if (previousAccuracy === "best" && Date.now() - cached.timestamp < 5_000) return
    }
  }

  try {
    if (previousAccuracy !== "best") await Location.setAccuracy("best")
    const until = Date.now() + 13_000
    let watched = restore ? await watchRestoredLocation(restore, 8_000) : null
    for (let attempt = 0; attempt < (restore ? 3 : 1) && Date.now() < until; attempt++) {
      const fix = watched ?? await deadline(Location.requestCurrent({ forceRequest: true }), until - Date.now(), null)
      watched = null
      if (fix && acceptableFix(fix, Date.now(), restore)) {
        const fresh = fromGPS(fix.latitude, fix.longitude, "当前位置")
        if (!initial) {
          onFix(fresh, true)
        } else {
          const moved = distance(initial, fresh)
          if (moved > 1) onFix(fresh, moved > 20)
        }
        if (restore && Storage.get<RestoreMarker>(restoreKey)?.time === restore.time) Storage.remove(restoreKey)
        return
      }
      if (restore && Date.now() < until) await new Promise<void>(resolve => setTimeout(resolve, 700))
    }
    if (!initial) throw new Error(restore
      ? "系统暂未提供恢复后的新位置。请稍后再点定位。"
      : "未取得当前位置，请检查定位服务和 Scripting 的精确位置权限。")
  } catch (error) {
    if (!initial) throw error
  } finally {
    if (previousAccuracy !== "best") await Location.setAccuracy(previousAccuracy).catch(() => {})
  }
}
