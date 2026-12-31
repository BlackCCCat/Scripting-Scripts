import type { NSObject } from "Foundation"
import { isScripting33OrLater } from "./access"
import { frontmostPid } from "./copySelection"
import type { PanelWindow } from "./PanelChrome"
import type { PanelShortcuts } from "./shortcuts"

// 旧版宿主可能消费快捷键，不能要求系统同时报告普通的 keyDown。
function isKeyboardActivation() {
  const { getClass, NSEventModifierFlags } = require("AppKit") as typeof import("AppKit")
  const event = getClass("NSEvent")
  if (event.send<number>("pressedMouseButtons")) return false
  const flags = event.send<number>("modifierFlags")
  if (flags & (NSEventModifierFlags.option | NSEventModifierFlags.control)) return true
  if (flags & NSEventModifierFlags.command) return false
  const { defineFunction } = require("FFI") as typeof import("FFI")
  const elapsed = defineFunction("CGEventSourceSecondsSinceLastEventType", {
    framework: "CoreGraphics", returns: "double", parameters: ["int32_t", "uint32_t"],
  })
  const mouse = Math.min(elapsed(0, 1), elapsed(0, 3))
  const key = elapsed(0, 10)
  if (mouse < 0.25 && mouse < key) return false
  // 快速松开 Option 时，窗口回调可能只赶得上修饰键变化事件。
  return Math.min(key, elapsed(0, 12)) < 0.65
}

export function observeSelectionRequests(
  panel: PanelWindow,
  floating: boolean,
  shortcuts: PanelShortcuts,
  refresh: (trigger: string, pid?: number) => void,
  screenshot: () => Promise<void>,
) {
  let previousPid: number | undefined
  let ownPid: number | undefined
  let leftAt = 0
  let timer: number | undefined
  // 挂载时已经启动取词，首次成为 keyWindow 仍属于同一次快捷键。
  let lastRequest = Date.now()
  const remove: (() => void)[] = []

  function schedule(trigger: string, explicit = false) {
    // 同一轮可能同时收到恢复和窗口通知，等待系统派发完来源应用的失焦事件。
    if (timer != null) return
    timer = setTimeout(() => {
      timer = undefined
      const now = Date.now()
      const source = now - leftAt < 600 ? previousPid : undefined
      if (!explicit && !source && ownPid && frontmostPid() === ownPid) return
      lastRequest = now
      refresh(trigger, source)
    }, 25)
  }

  shortcuts.receive = action => {
    if (shortcuts.screenshot) return
    if (action === "translate") {
      schedule("脚本恢复", true)
      return
    }
    // 截图快捷键同样会激活窗口，不能让焦点通知触发模拟复制或剪贴板翻译。
    if (timer != null) clearTimeout(timer)
    timer = undefined
    void screenshot().finally(() => { lastRequest = Date.now() })
  }

  function remember(pid?: number) {
    if (!pid || pid === ownPid) return
    previousPid = pid
    leftAt = Date.now()
  }

  if (floating) {
    let observingSource = false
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
      observingSource = true
    } catch {
      console.warn("[Translator] 无法监听来源应用切换。")
    }

    // 3.3 起，每次快捷键都由 onResume 交付。只监听来源应用失焦，不再轮询窗口。
    if (!isScripting33OrLater || !observingSource) observeFocusFallback()
  }

  function observeFocusFallback() {
    let wasKey = true
    let wasExternal = false
    function activated(trigger: string) {
      wasKey = true
      wasExternal = false
      if (shortcuts.screenshot || timer != null || Date.now() - lastRequest < 200) return
      try {
        if (isKeyboardActivation()) schedule(trigger)
      } catch {
        console.warn("[Translator] 无法判断浮窗激活方式。")
      }
    }
    panel.onFocus = () => activated("窗口通知")
    // 面板失去前台时可能仍是宿主的 keyWindow。只记进程和焦点，不轮询选区。
    const interval = setInterval(() => {
      const window = panel.current
      if (!window || shortcuts.screenshot) return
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

  if (shortcuts.pending) {
    shortcuts.receive(shortcuts.pending)
    shortcuts.pending = undefined
  }
  return () => {
    shortcuts.receive = undefined
    if (timer != null) clearTimeout(timer)
    for (const stop of remove) stop()
  }
}
