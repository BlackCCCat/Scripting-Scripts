import { createObjectScope, getClass, type NSObject } from "AppKit"
import { active, core } from "../macos/CoreAudio"
import type { AudioProcess } from "../shared/types"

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
          name = app?.send<string>("localizedName") || ""
          bundleIdentifier ||= app?.send<string>("bundleIdentifier") || null
        } catch {}
        const data = { objectID, pid, bundleIdentifier, name }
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
