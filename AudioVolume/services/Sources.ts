import { createObjectScope, getClass, type NSObject } from "AppKit"
import { active, core } from "../macos/CoreAudio"
import type { AudioProcess } from "../shared/types"

// A nested helper can have an unrelated identifier. Only accept a running
// host whose bundle actually encloses this executable, never a name match.
function enclosingApp(app: NSObject | null) {
  if (!app) return
  try {
    const path = app.send<string>("valueForKeyPath:", "executableURL.path")
    const root = path?.match(/^(.+?\.app)\/Contents\/(?:Frameworks|Helpers|XPCServices|PlugIns|Library)\//i)?.[1]
    if (!root) return
    const host = getClass("NSBundle").send<NSObject | null>("bundleWithPath:", root)
    const id = host?.send<string>("bundleIdentifier")
    if (!id) return
    const apps = getClass("NSRunningApplication").send<NSObject[] | NSObject>("runningApplicationsWithBundleIdentifier:", id)
    const candidate = Array.isArray(apps) ? apps[0] : apps.send<NSObject | null>("firstObject")
    if (candidate?.send("valueForKeyPath:", "bundleURL.path") === root) return id
  } catch { /* Fall back to the original HAL identity. */ }
}

const cache = new Map<string, AudioProcess>()
export function processes() {
  const targets = active()
  const live = new Set<string>()
  const scope = createObjectScope()
  try {
    const result = scope.run(() =>
      targets.map(({ id: objectID, pid }) => {
        const key = objectID + ":" + pid
        live.add(key)
        const existing = cache.get(key)
        if (existing) return existing
        let hostBundle: string | undefined
        let name = "",
          bundleIdentifier: string | null = null
        try {
          bundleIdentifier = core().string(objectID, "pbid")
        } catch {}
        try {
          const app = getClass("NSRunningApplication").send<NSObject | null>(
            "runningApplicationWithProcessIdentifier:",
            pid,
          )
          hostBundle = enclosingApp(app)
          name = app?.send<string>("localizedName") || ""
          bundleIdentifier ||= app?.send<string>("bundleIdentifier") || null
        } catch {}
        const data = { objectID, pid, bundleIdentifier, hostBundle, name }
        if (name || bundleIdentifier) cache.set(key, data)
        return data
      }),
    )
    for (const key of cache.keys()) if (!live.has(key)) cache.delete(key)
    return result
  } finally {
    scope.dispose()
  }
}

// Private devices are visible to other instances of this script in the same host.
// Don't automatically take over a process already routed by the other window.
export function occupied(row: {processes: AudioProcess[]}) {
  const h = core()
  return h.ids(1, "dev#").some(id => {
    const uid = h.string(id, "uid ")
    return uid.startsWith("AudioVolume.Native.") && row.processes.some(p => uid.includes("/" + p.objectID + ":" + p.pid + "/"))
  })
}

export { watchStreams } from "../macos/AudioEvents"
