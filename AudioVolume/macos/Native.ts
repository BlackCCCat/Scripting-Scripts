import { createObjectScope, getClass, objectOut, type NSObject } from "AppKit"
import { Script } from "scripting"
import type { Adjustment, Browser, Candidate, PrivacyPane } from "../shared/types"
import { access, currentDevice, parseSound, systemSound } from "./System"

export async function openPrivacy(pane: PrivacyPane) {
  const url = "x-apple.systempreferences:com.apple.preference.security?Privacy_" + pane
  if (!await Safari.openURL(url).catch(() => false))
    await Safari.openURL("x-apple.systempreferences:com.apple.preference.security").catch(() => false)
}

// A working Shell can be missing from requestAccess's returned list.
let checkedAt = 0
export async function checkAccess(force = false) {
  if (!force && access.shell && access.objc && Date.now() - checkedAt < 15000) return
  const grants: string[] = await Script.requestAccess(["appVolume", "shellExecution", "objcRuntime"]).catch(() => [])
  access.objc = grants.includes("objcRuntime")
  access.shell = grants.includes("shellExecution") || await Shell.run("/usr/bin/true", {timeout: 2})
    .then(r => r.exitCode === 0, () => false)
  checkedAt = Date.now()
}

function scoped<T>(fn: () => T) {
  const scope = createObjectScope()
  try { return scope.run(fn) } finally { scope.dispose() }
}

export function runningApplication(bundle: string) {
  if (!access.objc) return undefined
  try {
    return scoped(() => {
      const list = getClass("NSRunningApplication").send<NSObject | NSObject[]>("runningApplicationsWithBundleIdentifier:", bundle)
      if (!(Array.isArray(list) ? list.length : list.send<number>("count"))) return null
      const app = Array.isArray(list) ? list[0] : list.send<NSObject>("firstObject")
      if (app.send<boolean>("isTerminated")) return null
      return {bundle, pid: app.send<number>("processIdentifier"), name: app.send<string>("localizedName") || bundle}
    })
  } catch {}
}

type BrowserApp = Candidate & {browser: Browser}
export function runningBrowsers(): BrowserApp[] | undefined {
  const result: BrowserApp[] = []
  for (const browser of ["Safari", "Google Chrome"] as const) {
    const app = runningApplication(browser === "Safari" ? "com.apple.Safari" : "com.google.Chrome")
    if (app === undefined) return undefined
    if (app) result.push({...app, name: browser, browser, kind: "browser"})
  }
  return result
}

export function appleScript(source: string) {
  return scoped(() => {
    const script = getClass("NSAppleScript").alloc().initWithSource(source)
    const result = script.send<NSObject>("executeAndReturnError:", objectOut("NSDictionary"))
    return result.send<string>("stringValue")
  })
}

// Keep hardware writes serialized in SoundWriter. Avoid launching osascript
// every two seconds just to read the output level and mute flag.
export async function outputSound(change: Adjustment = {}) {
  if (access.objc && change.level == null && change.muted == null) try {
    return parseSound(appleScript(
      'set v to get volume settings\nreturn (output volume of v as text) & "," & (output muted of v as text)'))
  } catch { /* Unsupported routes can still work through the shell. */ }
  return systemSound(change)
}

export async function readOutput() {
  const [device, sound] = await Promise.all([currentDevice(), outputSound().catch(() => null)])
  return {device, sound}
}
export type Output = Awaited<ReturnType<typeof readOutput>>
