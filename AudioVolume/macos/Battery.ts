import { getClass, type NSObject } from "AppKit"
import { scoped } from "./Native"
import type { AudioDevice } from "./Device"

export type Metric = {icon: string, label: string}
export type Batteries = Record<string, Metric[]>
export function batteryMetrics(read: (selector: string) => number) {
  function level(part: string) {
    try {
      const value = read("batteryPercent" + part)
      // IOBluetooth also uses zero for unsupported fields.
      if (Number.isInteger(value) && value > 0 && value <= 100) return value
    } catch {}
  }
  const left = level("Left"), right = level("Right"), box = level("Case")
  const main = left || right ? undefined : level("Single") ?? level("Combined")
  const metrics: Metric[] = []
  if (left) metrics.push({icon: "airpod.left", label: "左 " + left + "%"})
  if (right) metrics.push({icon: "airpod.right", label: "右 " + right + "%"})
  if (main) metrics.push({icon: "battery." + Math.round(main / 25) * 25 + "percent", label: main + "%"})
  if (box) metrics.push({icon: "airpods.chargingcase", label: "盒 " + box + "%"})
  return metrics
}

// Only resolve the exact Bluetooth endpoint advertised by Core Audio. Never
// enumerate paired devices or match headphones by a potentially shared name.
export function batteryAddress(uid: string) {
  return /^([a-f\d]{2}(?:[:-][a-f\d]{2}){5})(?::output)?$/i.exec(uid)?.[1].replace(/:/g, "-")
}

let cached: {key: string, until: number, values: Batteries} | undefined
export function invalidateBatteries() { cached = undefined }

export function batteries(outputs: AudioDevice[], cacheOnly = false): Batteries {
  const devices = outputs.filter(d => batteryAddress(d.uid))
  const key = devices.map(d => d.id + ":" + d.uid).join("|")
  if (!key) { cached = undefined; return {} }
  if (cached?.key === key && cached.until > Date.now()) return cached.values
  if (cacheOnly) return {}
  const values: Batteries = {}
  try {
    scoped(() => {
      const bundle = getClass("NSBundle").send<NSObject>("bundleWithPath:", "/System/Library/Frameworks/IOBluetooth.framework")
      if (!bundle.send<boolean>("isLoaded")) bundle.send("load")
      const cls = getClass("IOBluetoothDevice")
      for (const {uid} of devices) {
        try {
          const device = cls.send<NSObject | null>("deviceWithAddressString:", batteryAddress(uid))
          if (!device?.send<boolean>("isConnected")) continue
          const metrics = batteryMetrics(key => device.send<number>(key))
          if (metrics.length) values[uid] = metrics
        } catch { /* No battery service on this endpoint. */ }
      }
    })
  } catch { /* The framework or Bluetooth access may be unavailable. */ }
  cached = {key, values, until: Date.now() + (Object.keys(values).length === devices.length ? 45000 : 1200)}
  return values
}
