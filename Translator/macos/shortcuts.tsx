import { Navigation, Script } from "scripting"
import { requestMacAccess } from "./access"
import type { PanelWindow } from "./PanelChrome"
import type { Selection } from "./selection"

export type Shortcut = "translate" | "ocr"
export type PanelShortcuts = {
  pending?: Shortcut
  receive?: (action: Shortcut) => void
  screenshot?: Promise<Selection | undefined>
}

function shortcut(action: unknown, source?: string): Shortcut | undefined {
  if (source && source !== "other") return
  if (action === "translate" || action === "ocr") return action
}

export async function captureScreen(shortcuts: PanelShortcuts, panel?: PanelWindow) {
  const { readScreenText } = require("./screenOCR") as typeof import("./screenOCR")
  const window = panel?.current
  window?.send("orderOut:", null)
  shortcuts.screenshot = readScreenText().finally(() => {
    // 恢复窗口会同步触发 didBecomeKey。此时仍属于截图过程，不应启动划词。
    if (window && panel?.current === window) window.send("makeKeyAndOrderFront:", null)
  })
  try {
    const result = await shortcuts.screenshot
    if (result?.message) {
      await Dialog.alert({ title: "截图翻译失败", message: result.message })
      return
    }
    return result
  } finally {
    shortcuts.screenshot = undefined
  }
}

async function openPanel(shortcuts: PanelShortcuts, action: Shortcut) {
  // 冷启动先框选，取消时不加载浮窗、引擎或剪贴板。
  const initial = action === "ocr" ? await captureScreen(shortcuts) : undefined
  if (action === "ocr" && !initial && !shortcuts.pending) return
  const startedAt = Date.now()
  const [grants, available] = await Promise.all([
    requestMacAccess({
      cRuntime: "读取其他应用中选中的文字，供划词翻译使用。",
      objcRuntime: "管理翻译浮窗、跟踪来源窗口，并在截图时临时隐藏浮窗。",
    }),
    Navigation.getPanelAvailableSize(),
  ])
  const { presentSelectionTranslation } = require("./SelectionPanel") as typeof import("./SelectionPanel")
  await presentSelectionTranslation(startedAt, grants, available, shortcuts, shortcuts.pending ? undefined : initial)
}

export async function runMacTranslator() {
  let panel: Promise<void> | undefined
  let shortcuts: PanelShortcuts
  function dispatch(action: Shortcut) {
    if (!panel) {
      shortcuts = {}
      panel = openPanel(shortcuts, action).finally(() => { panel = undefined })
    } else if (shortcuts.receive) {
      shortcuts.receive(action)
    } else if (!shortcuts.screenshot || action !== "ocr") {
      // 宿主可能在授权或浮窗挂载期间交付下一次快捷键。
      shortcuts.pending = action
    }
  }

  const unsubscribe = Script.onResume(event => {
    const action = shortcut(event.queryParameters?.action, event.invocation?.source)
    if (action) dispatch(action)
  })
  try {
    const action = shortcut(Script.queryParameters?.action, Script.invocation?.source)
    if (action) {
      dispatch(action)
    } else {
      const { MacSettingsView } = require("./MacSettingsView") as typeof import("./MacSettingsView")
      await Navigation.present({ element: <MacSettingsView />, width: 620, height: 640 })
    }
    await panel
  } finally {
    unsubscribe()
  }
}
