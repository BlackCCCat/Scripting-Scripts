import { getClass, type NSObject } from "AppKit"
import { scoped } from "./Native"
import type { Candidate, Source } from "../shared/types"
import { classify } from "../services/Transport"

const cache = new Map<string, Candidate["kind"] | undefined>()
function dictionary(app: NSObject, bundle: string) {
  if (cache.has(bundle)) return cache.get(bundle)
  let kind: Candidate["kind"] | undefined
  try {
    const b = getClass("NSBundle").send<NSObject>("bundleWithURL:", app.send("bundleURL"))
    const file = b.send<string>("objectForInfoDictionaryKey:", "OSAScriptingDefinition")
    if (/^[^/]+\.sdef$/i.test(file)) {
      const path = b.send<string>("resourcePath") + "/" + file
      kind = classify(
        getClass("NSString").send<string>("stringWithContentsOfFile:encoding:error:", path, 4, null),
      )
    }
  } catch {}
  cache.set(bundle, kind)
  return kind
}

// Fetch cheap columns in bulk. A launch/exit can race these reads, so
// never address an app using these hints alone. Verify each candidate again.
function hints(ws: NSObject, count: number) {
  try {
    const column = (name: string) => ws.send<unknown>("valueForKeyPath:", "runningApplications." + name)
    const policy = column("activationPolicy")
    const bundles = column("bundleIdentifier")
    const pids = column("processIdentifier")
    if (Array.isArray(policy) && Array.isArray(bundles) && Array.isArray(pids) &&
        policy.length === count && bundles.length === count && pids.length === count &&
        policy.every(n => typeof n === "number") && pids.every(Number.isInteger)) {
      return {policy, bundles, pids}
    }
  } catch { /* Older bridges may only expose individual applications. */ }
}

export function discover(sources: Source[], known: Candidate[]) {
  const pids = new Set<number>()
  const previous = new Map(known.map(p => [p.pid, p.bundle]))
  const owners = new Set(["com.waizx.aduoer", "com.endel.endel", "com.apple.Safari", "com.google.Chrome"])
  for (const source of sources) {
    if (source.browser) continue
    if (source.ownerBundle) owners.add(source.ownerBundle)
    for (const process of source.processes) {
      pids.add(process.pid)
      if (process.bundleIdentifier) owners.add(process.bundleIdentifier)
    }
  }
  return scoped(() => {
    const ws = getClass("NSWorkspace").send<NSObject>("sharedWorkspace")
    const apps = ws.send<NSObject[] | NSObject>("runningApplications")
    const count = Array.isArray(apps) ? apps.length : apps.send<number>("count")
    const columns = hints(ws, count)
    const result: Candidate[] = []
    for (let i = 0; i < count; i++) {
      try {
        if (columns) {
          if (columns.policy[i] !== 0) continue
          const id = columns.bundles[i]
          if (cache.has(id) && !cache.get(id) && !owners.has(id) && !pids.has(columns.pids[i]) &&
              previous.get(columns.pids[i]) !== id) continue
        }
        const app = Array.isArray(apps) ? apps[i] : apps.send<NSObject>("objectAtIndex:", i)
        if (app.send("activationPolicy") !== 0) continue
        const bundle = app.send<string>("bundleIdentifier")
        if (!bundle || !/^[a-z0-9][a-z0-9.-]+$/i.test(bundle)) continue
        const pid = app.send<number>("processIdentifier")
        const browser = bundle === "com.apple.Safari" ? "Safari" : bundle === "com.google.Chrome" ? "Google Chrome" : undefined
        const active = owners.has(bundle) || pids.has(pid) || previous.get(pid) === bundle
        const kind = browser ? "browser" : (dictionary(app, bundle) ?? (active ? "accessibility" : undefined))
        if (kind) result.push({ pid, name: app.send<string>("localizedName") || bundle, bundle, kind, browser })
      } catch {}
    }
    return result
  })
}
