import { getClass, type NSObject } from "AppKit"
import { scoped } from "../macos/Native"
import type { DisplayRow } from "../shared/types"

export type AppBadge = { name?: string; icon?: UIImage }
type Badges = Record<string, AppBadge>

function identity(row: DisplayRow) {
  const process = row.processes[0]
  const id = row.ownerBundle || row.player?.bundle || process?.bundleIdentifier || process?.name || ""
  return /^[a-z0-9-]+(?:[.][a-z0-9-]+)+$/i.test(id) ? id : ""
}

export function badgeKey(row: DisplayRow) {
  return row.browser || row.pid + "/" + (identity(row) || row.id)
}

function thumbnail(image: NSObject) {
  const small = getClass("NSImage").alloc().initWithSize({ width: 36, height: 36 })
  small.send("lockFocus")
  try {
    image.send("drawInRect:", { x: 0, y: 0, width: 36, height: 36 })
  } finally {
    small.send("unlockFocus")
  }
  const data = Data.fromUint8Array(small.send<Uint8Array>("TIFFRepresentation"))
  return data ? (UIImage.fromData(data) ?? undefined) : undefined
}

// A row is first drawn with its final icon. Keep only a small in-memory
// working set so re-opening a paused player does not redraw its image.
const badges = new Map<string, AppBadge>()
export function loadBadges(rows: DisplayRow[]) {
  const result: Badges = {}
  const missing = rows.filter(row => {
    const key = badgeKey(row)
    const cached = badges.get(key)
    if (!cached) return true
    result[key] = cached
    return false
  })
  if (missing.length) try { fetchBadges(missing, result) } catch {}
  return result
}

function fetchBadges(rows: DisplayRow[], result: Badges) {
  scoped(() => {
    const ws = getClass("NSWorkspace").send<NSObject>("sharedWorkspace")
    for (const row of rows) {
      try {
        const bundle =
          row.browser === "Safari" ? "com.apple.Safari" : row.browser ? "com.google.Chrome" : identity(row)
        const app = getClass("NSRunningApplication").send<NSObject | null>(
          "runningApplicationWithProcessIdentifier:",
          row.player?.pid ?? row.pid,
        )
        const url = bundle && ws.send<NSObject | null>("URLForApplicationWithBundleIdentifier:", bundle)
        const path = url && url.send<string>("path")
        const image = path ? ws.send<NSObject>("iconForFile:", path) : app?.send<NSObject>("icon")
        const name =
          row.browser ||
          (path &&
            getClass("NSFileManager")
              .send<NSObject>("defaultManager")
              .send<string>("displayNameAtPath:", path)
              ?.replace(/\.app$/i, "")) ||
          app?.send<string>("localizedName")
        const key = badgeKey(row)
        const icon = image && thumbnail(image)
        result[key] = {name, icon}
        if (icon) {
          badges.set(key, result[key])
          if (badges.size > 32) badges.delete(badges.keys().next().value!)
        }
      } catch {
        /* Keep the native fallback symbol for a helper without a bundle. */
      }
    }
  })
}
