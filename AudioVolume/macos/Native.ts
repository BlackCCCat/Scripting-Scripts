import { NSURL, createObjectScope, getClass, objectOut, type NSObject } from "AppKit"
import { Script } from "scripting"
import type { BrowserApp, Candidate, PrivacyPane } from "../shared/types"
import { access } from "./System"

export function openPrivacy(pane: PrivacyPane) {
  if (!access.ready) return
  const base = "x-apple.systempreferences:com.apple.preference.security"
  try {
    scoped(() => {
      const workspace = getClass("NSWorkspace").send<NSObject>("sharedWorkspace")
      for (const url of [base + "?Privacy_" + pane, base]) {
        const target = NSURL.URLWithString(url)
        if (target && workspace.send<boolean>("openURL:", target)) break
      }
    })
  } catch { /* The panel also displays the manual path to System Settings. */ }
}

export async function checkAccess(force = false) {
  if (access.ready && !force) return
  const grants: string[] = await Script.requestAccess({
    objcRuntime: "识别正在运行的应用和浏览器，控制对应的音频播放。",
    cRuntime: "调用 Core Audio 读取音频设备和进程信息，调节系统及应用音量。",
  }).catch(() => [])
  access.ready = grants.includes("objcRuntime") && grants.includes("cRuntime")
}

export function scoped<T>(fn: () => T) {
  const scope = createObjectScope()
  try {
    return scope.run(fn)
  } finally {
    scope.dispose()
  }
}

export function runningApplication(bundle: string, unique = false) {
  if (!access.ready) return undefined
  try {
    return scoped(() => {
      const list = getClass("NSRunningApplication").send<NSObject | NSObject[]>(
        "runningApplicationsWithBundleIdentifier:",
        bundle,
      )
      const count = Array.isArray(list) ? list.length : list.send<number>("count")
      if (!count || (unique && count !== 1)) return null
      const app = Array.isArray(list) ? list[0] : list.send<NSObject>("firstObject")
      if (app.send<boolean>("isTerminated")) return null
      return {
        bundle,
        pid: app.send<number>("processIdentifier"),
        name: app.send<string>("localizedName") || bundle,
      }
    })
  } catch {}
}

export function runningBrowsers(): BrowserApp[] | undefined {
  const result: BrowserApp[] = []
  for (const browser of ["Safari", "Google Chrome"] as const) {
    const app = runningApplication(browser === "Safari" ? "com.apple.Safari" : "com.google.Chrome")
    if (app === undefined) return undefined
    if (app) result.push({ ...app, name: browser, browser, kind: "browser" })
  }
  return result
}

// Reuse the full and targeted read-only scripts for each browser.
// Every execution still queries the browser. Never cache control commands.
type Query = {pid: number, source: string, script: NSObject, scope: ReturnType<typeof createObjectScope>}
const queries = new Map<string, Query>()
export function releaseQueries(pid?: number) {
  for (const [key, query] of queries) {
    if (pid != null && query.pid !== pid) continue
    queries.delete(key)
    try { query.scope.dispose() } catch { /* The host may already have disposed the view. */ }
  }
}

function cachedQuery(target: Candidate, source: string, partial: boolean) {
  const key = target.bundle + (partial ? ":known" : ":all")
  const old = queries.get(key)
  if (old && old.pid === target.pid && old.source === source) return old
  if (old) {
    queries.delete(key)
    old.scope.dispose()
  }
  const scope = createObjectScope()
  try {
    const query = scope.run(() => ({
      scope, source, pid: target.pid, script: getClass("NSAppleScript").alloc().initWithSource(source),
    }))
    queries.set(key, query)
    return query
  } catch (e) {
    scope.dispose()
    throw e
  }
}

function appleScript(source: string, compiled?: NSObject) {
  return scoped(() => {
    const script = compiled ?? getClass("NSAppleScript").alloc().initWithSource(source)
    const error = objectOut("NSDictionary")
    const result = script.send<NSObject | null>("executeAndReturnError:", error)
    if (!result) return error.read()?.NSAppleScriptErrorNumber === -1743 ? "denied" : "failed"
    return result.send<string>("stringValue") ?? ""
  })
}

// Yield before crossing the synchronous Apple event bridge so the pending
// control can paint. The generated scripts impose their own event timeouts.
export async function execute(source: string, target?: Candidate, background?: {active: () => boolean, partial: boolean}) {
  if (!access.ready) throw Error("需要原生运行时权限")
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  if (background && !background.active()) return "idle"
  if (target && runningApplication(target.bundle, true)?.pid !== target.pid) return "idle"
  if (background && target?.browser) {
    const query = cachedQuery(target, source, background.partial)
    return query.scope.run(() => appleScript(source, query.script))
  }
  return appleScript(source)
}
