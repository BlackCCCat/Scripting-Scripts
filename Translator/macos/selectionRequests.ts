import { Script } from "scripting"
import type { NSObject } from "Foundation"
import { frontmostPid } from "./copySelection"
import type { PanelWindow } from "./PanelChrome"

// 全局快捷键可能被宿主消费，不能要求系统同时报告普通的 keyDown。
function activationKind() {
  const { getClass, NSEventModifierFlags } = require("AppKit") as typeof import("AppKit")
  const event = getClass("NSEvent")
  if (event.send<number>("pressedMouseButtons")) return "鼠标"
  const flags = event.send<number>("modifierFlags")
  if (flags & (NSEventModifierFlags.option | NSEventModifierFlags.control)) return "组合键"
  if (flags & NSEventModifierFlags.command) return "其他"
  const { defineFunction } = require("FFI") as typeof import("FFI")
  const elapsed = defineFunction("CGEventSourceSecondsSinceLastEventType", {
    framework: "CoreGraphics", returns: "double", parameters: ["int32_t", "uint32_t"],
  })
  const mouse = Math.min(elapsed(0, 1), elapsed(0, 3))
  const key = elapsed(0, 10)
  if (mouse < 0.25 && mouse < key) return "鼠标"
  // 快速松开 Option 时，窗口回调可能只赶得上修饰键变化事件。
  return Math.min(key, elapsed(0, 12)) < 0.65 ? "键盘" : "其他"
}

export function observeSelectionRequests(panel: PanelWindow, floating: boolean, refresh: (trigger: string, pid?: number) => void) {
  let previousPid: number | undefined
  let ownPid: number | undefined
  let leftAt = 0
  let timer: number | undefined
  // 挂载时已经启动取词，首次成为 keyWindow 仍属于同一次快捷键。
  let lastRequest = Date.now()
  const remove: (() => void)[] = []

  function schedule(trigger: string) {
    // 同一轮可能同时收到恢复和窗口通知，等待系统派发完来源应用的失焦事件。
    if (timer != null || Date.now() - lastRequest < 200) return
    timer = setTimeout(() => {
      timer = undefined
      const now = Date.now()
      const source = now - leftAt < 600 ? previousPid : undefined
      if (!source && ownPid && frontmostPid() === ownPid) return
      lastRequest = now
      refresh(trigger, source)
    }, 25)
  }

  remove.push(Script.onResume(event => {
    if (event.queryParameters?.action === "translate") schedule("脚本恢复")
  }))

  if (floating) {
    try {
      const { getClass } = require("AppKit") as typeof import("AppKit")
      const workspace = getClass("NSWorkspace").send<NSObject>("sharedWorkspace")
      ownPid = getClass("NSProcessInfo").send<NSObject>("processInfo").send<number>("processIdentifier")
      const center = workspace.send<NSObject>("notificationCenter")
      const token = center.send<NSObject>("addObserverForName:object:queue:usingBlock:",
        "NSWorkspaceDidDeactivateApplicationNotification", null, null, (note: NSObject) => {
          const app = note.send<NSObject | null>("valueForKeyPath:", "userInfo.NSWorkspaceApplicationKey")
          remember(app?.send<number>("processIdentifier"))
        })
      remove.push(() => center.send("removeObserver:", token))
    } catch {
      console.warn("[Translator] 无法监听来源应用切换。")
    }

    function remember(pid?: number) {
      if (!pid || pid === ownPid) return
      previousPid = pid
      leftAt = Date.now()
    }

    let wasKey = true
    let wasExternal = false
    function activated(trigger: string) {
      wasKey = true
      wasExternal = false
      try {
        const kind = activationKind()
        if (kind === "组合键" || kind === "键盘") schedule(trigger)
      } catch {
        console.warn("[Translator] 无法判断浮窗激活方式。")
      }
    }
    panel.onFocus = () => activated("窗口通知")
    // 面板失去前台时可能仍是宿主的 keyWindow。只记进程和焦点，不轮询选区。
    const interval = setInterval(() => {
      const window = panel.current
      if (!window) return
      let key: boolean
      try {
        key = window.send<boolean>("isKeyWindow")
      } catch {
        clearInterval(interval)
        console.warn("[Translator] 无法读取浮窗焦点状态。")
        return
      }
      const pid = ownPid ? frontmostPid() : undefined
      const external = !!pid && pid !== ownPid
      if (external) remember(pid)
      if (key && !wasKey) activated("窗口状态")
      else if (key && wasExternal && pid === ownPid) activated("前台切换")
      wasKey = key
      if (pid) wasExternal = external
    }, 150)
    remove.push(() => {
      panel.onFocus = undefined
      clearInterval(interval)
    })
  }
  return () => {
    if (timer != null) clearTimeout(timer)
    for (const stop of remove) stop()
  }
}
