import { createObjectScope, getClass, type NSObject } from "AppKit"
import {
  addRunLoopSource, block, borrowed, callback, cfOut, cfString, cfType, context, defineFunction,
  dispatchQueue, mainQueue, manageCallback, owned,
} from "FFI"
import { browserFor } from "../services/BrowserMedia"
import type { Browser } from "../shared/types"
import { core, four } from "./CoreAudio"
import { scoped } from "./Native"

export type BrowserEvent = "launch" | "exit" | "focus" | "audio" | "tabs" | "wake" | "sleep"
type Notify = (event: BrowserEvent, browser?: Browser) => void

// NSWorkspace has a separate notification center. Don't retain userInfo or
// forward changes to unrelated applications to the media scanner.
export function observeWorkspace(notify: Notify) {
  const scope = createObjectScope()
  const tokens: NSObject[] = []
  const events = {
    DidLaunchApplication: "launch", DidTerminateApplication: "exit",
    DidActivateApplication: "focus", DidDeactivateApplication: "focus",
    ScreensDidSleep: "sleep", ScreensDidWake: "wake", DidWake: "wake",
  } as const
  let center: NSObject
  let closed = false
  function stop() {
    if (closed) return
    closed = true
    try {
      scope.run(() => {
        for (const token of tokens) center.send("removeObserver:", token)
      })
    } catch { /* The host also unregisters observers when the script ends. */ }
    finally { scope.dispose() }
  }
  try {
    scope.run(() => {
      center = getClass("NSWorkspace").send<NSObject>("sharedWorkspace").send<NSObject>("notificationCenter")
      for (const [name, event] of Object.entries(events)) {
        tokens.push(center.send<NSObject>("addObserverForName:object:queue:usingBlock:",
          "NSWorkspace" + name + "Notification", null, null, (note: NSObject) => {
            if (closed) return
            if (event === "wake" || event === "sleep") return notify(event)
            try {
              const bundle = note.send<string>("valueForKeyPath:", "userInfo.NSWorkspaceApplicationKey.bundleIdentifier")
              if (bundle === "com.apple.Safari") notify(event, "Safari")
              if (bundle === "com.google.Chrome") notify(event, "Google Chrome")
            } catch { /* The process may have disappeared already. */ }
          }))
      }
    })
    return stop
  } catch {
    stop()
  }
}

function audioBrowser(id: number) {
  const hal = core()
  const bundle = hal.string(id, "pbid")
  const browser = browserFor(bundle, "")
  if (browser || (bundle && !bundle.startsWith("com.apple.WebKit"))) return browser
  return scoped(() => {
    const app = getClass("NSRunningApplication").send<NSObject | null>(
      "runningApplicationWithProcessIdentifier:", hal.number(id, "ppid"))
    return browserFor(bundle, app?.send<string>("localizedName") ?? "")
  })
}

// Use HAL's main dispatch queue for the pointer-bearing Block. Never call JS
// on an audio thread or keep the callback's borrowed address array.
export function observeAudio(notify: Notify) {
  const {address} = core()
  const listener = block({returns: "void", parameters: ["uint32_t", address]})
  const signature = {framework: "CoreAudio", returns: "int32_t",
    parameters: ["uint32_t", address, dispatchQueue, listener]} as const
  const add = defineFunction("AudioObjectAddPropertyListenerBlock", signature)
  const remove = defineFunction("AudioObjectRemovePropertyListenerBlock", signature)
  const queue = mainQueue()
  let closed = false
  let timer: number | undefined
  function watch(id: number, code: string, changed: () => void, scope = "glob") {
    const property = address.allocate()
    let registered = false
    const token = listener.bind(() => { if (registered && !closed) changed() })
    try {
      property.write(0, {selector: four(code), scope: four(scope), element: 0})
      registered = add(id, property, queue, token) === 0
      if (!registered) return
      return () => {
        if (!registered) return
        registered = false
        try { remove(id, property, queue, token) }
        catch { /* A retired HAL object no longer has a listener list. */ }
        finally { token.dispose(); property.dispose() }
      }
    } finally {
      if (!registered) { token.dispose(); property.dispose() }
    }
  }

  // On some Macs piro reads change without a piro notification. Running
  // and output-device changes both wake us, including duplex streams.
  function watchOutput(id: number, changed: () => void) {
    const running = watch(id, "pir?", changed)
    let devices: (() => void) | undefined
    try { devices = watch(id, "pdv#", changed, "outp") }
    catch { /* The process may have already exited. */ }
    if (!running && !devices) return
    return () => { running?.(); devices?.() }
  }

  const watched = new Map<number, {browser: Browser, stop: () => void}>()
  let known = new Set<number>()
  function reconcile(initial = false) {
    if (closed) return
    const ids = new Set(core().ids(1, "prs#"))
    for (const [id, entry] of watched) {
      if (ids.has(id)) continue
      watched.delete(id)
      entry.stop()
      notify("audio", entry.browser)
    }
    for (const id of ids) {
      if (known.has(id)) continue
      try {
        const browser = audioBrowser(id)
        if (!browser) continue
        const stop = watchOutput(id, () => notify("audio", browser))
        if (stop) watched.set(id, {browser, stop})
        if (!initial) notify("audio", browser)
      } catch { /* HAL can retire a process between listing it and attaching. */ }
    }
    known = ids
  }
  let unlist: (() => void) | undefined
  function stop() {
    if (closed) return
    closed = true
    if (timer != null) clearTimeout(timer)
    try {
      unlist?.()
      for (const entry of watched.values()) entry.stop()
    } finally { queue.dispose() }
  }
  try {
    unlist = watch(1, "prs#", () => {
      if (timer != null) return
      timer = setTimeout(() => {
        timer = undefined
        try { reconcile() } catch { /* Retry on the next list change. */ }
      }, 120)
    })
    if (unlist) {
      reconcile(true)
      return stop
    }
  } catch { /* Unsupported block signatures fall back to periodic checks. */ }
  stop()
}

// Chrome often keeps the same HAL stream across pauses and tab changes.
// Only subscribe to focus transitions. Never read AX titles, values or web content.
export function observeTabs(pid: number, notify: Notify) {
  const framework = "ApplicationServices"
  if (!defineFunction("AXIsProcessTrusted", {framework, returns:"uint8_t", parameters:[]})()) return
  const type = (name: string, source: string = framework) => cfType(
    defineFunction(name, {framework: source, returns:"size_t", parameters:[]})())
  const observer = type("AXObserverGetTypeID"), element = type("AXUIElementGetTypeID")
  const source = type("CFRunLoopSourceGetTypeID", "CoreFoundation")
  const fields = [borrowed(observer), borrowed(element), borrowed("CFStringRef")] as const
  const handler = callback({returns:"void", parameters:[...fields, context]})
  const result = cfOut(owned(observer))
  const status = {framework, returns:"int32_t"} as const
  const create = defineFunction("AXObserverCreate", {...status, parameters:["int32_t", handler, result]})
  const getSource = defineFunction("AXObserverGetRunLoopSource",
    {framework, returns:borrowed(source), parameters:[fields[0]]})
  const add = defineFunction("AXObserverAddNotification", {...status, parameters:[...fields, context]})
  const name = "CFRunLoopSourceInvalidate"
  const invalidate = defineFunction(name, {framework:"CoreFoundation", returns:"void", parameters:[borrowed(source)]})
  const app = defineFunction("AXUIElementCreateApplication",
    {framework, returns:owned(element), parameters:["int32_t"]})(pid)
  if (!app) return
  const out = result.allocate()
  let closed = false
  const token = handler.bind(() => {
    if (!closed) notify("tabs", "Google Chrome")
  }, {delivery:"async", capacity:1, overflow:"dropOldest"})
  let listening = false
  let registered = false
  let loop: ReturnType<typeof addRunLoopSource> | undefined
  let ref: ReturnType<typeof getSource> = null
  let obs: typeof out.value = null
  try {
    if (create(pid, token, out) || !(obs = out.value)) return
    ref = getSource(obs)
    if (!ref) return
    for (const label of ["AXFocusedUIElementChanged", "AXFocusedWindowChanged", "AXWindowCreated"]) {
      const key = cfString(label)
      try {
        if (add(obs, app, key, null) === 0) listening = true
      } finally { key.dispose() }
    }
    if (!listening) return
    loop = addRunLoopSource(ref, "common")
    // The app may have exited already. Invalidate the local source before
    // releasing its AXObserver, without a final RPC to the terminated PID.
    const owner = obs
    const managed = manageCallback(token, {source:loop,
      unregister:[{framework:"CoreFoundation", name, args:[ref]}]})
    registered = true
    return () => {
      closed = true
      void managed.close().then(() => owner.dispose()).catch(() => { /* Host retries on teardown. */ })
    }
  } finally {
    if (!registered) {
      if (ref) invalidate(ref)
      loop?.dispose()
      obs?.dispose()
      token.dispose()
    }
    ref?.dispose()
    app.dispose()
  }
}