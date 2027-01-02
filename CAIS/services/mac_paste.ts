import { getClass, type NSObject } from "AppKit"
import { borrowed, defineFunction, owned } from "FFI"
import { Script } from "scripting"
import { currentChangeCount } from "./pasteboard_adapter"

type PasteTarget = { app: NSObject; pid: number; host: number }
export type PasteTargetResult = PasteTarget | string

function frontmostApp() {
  const workspace = getClass("NSWorkspace").send<NSObject>("sharedWorkspace")
  return workspace.send<NSObject | null>("frontmostApplication")
}

function processID(app: NSObject | null) {
  const pid = Number(app?.send<number>("processIdentifier"))
  return Number.isInteger(pid) && pid > 0 ? pid : undefined
}

// A status button click can activate Scripting before the button action runs.
// Only reuse a target captured while entering this same status item.
export function macPasteTarget(hovered?: PasteTargetResult): PasteTargetResult {
  try {
    const app = frontmostApp()
    const pid = processID(app)
    const host = processID(getClass("NSRunningApplication").send<NSObject>("currentApplication"))
    if (!host) return "无法读取 Scripting 的进程标识。"
    if (app && pid && pid !== host) return { app, pid, host }
    if (hovered && typeof hovered !== "string" && hovered.host === host) return hovered
    return pid === host ? "当前焦点在 Scripting，请先在目标应用中放置光标。" : "未能读取前台应用。"
  } catch (error) {
    const code = (error as { code?: string })?.code
    if (code === "SCRIPT_API_ACCESS_DENIED") return "请允许 CAIS 的 Objective-C 运行时权限。"
    console.warn("[CAIS] 读取粘贴目标失败", error)
    return `读取前台应用失败：${code || (error instanceof Error ? error.message : "AppKit 调用异常")}`
  }
}

// IOHIDLib.h: PostEvent is distinct from listening to keyboard input.
const postEvent = 0
const accessGranted = 0
const accessUnknown = 2

function bindPasteEvents() {
  const framework = "CoreGraphics"
  const event = borrowed("CFTypeRef")
  return {
    checkAccess: defineFunction("IOHIDCheckAccess", { framework: "IOKit", returns: "uint32_t", parameters: ["uint32_t"] }),
    requestAccess: defineFunction("IOHIDRequestAccess", { framework: "IOKit", returns: "bool", parameters: ["uint32_t"] }),
    create: defineFunction("CGEventCreateKeyboardEvent", {
      framework, returns: owned("CFTypeRef"), parameters: [event, "uint16_t", "bool"],
    }),
    setFlags: defineFunction("CGEventSetFlags", { framework, returns: "void", parameters: [event, "uint64_t"] }),
    post: defineFunction("CGEventPostToPid", { framework, returns: "void", parameters: ["int32_t", event] }),
  }
}

let events: ReturnType<typeof bindPasteEvents> | undefined

// Return focus before closing the popover so Scripting doesn't surface its main window.
export async function restoreMenuTarget(target: PasteTargetResult): Promise<boolean> {
  if (typeof target === "string" || target.app.send<boolean>("isTerminated")) return false
  let pid = processID(frontmostApp())
  if (pid === target.host) {
    target.app.send("activateWithOptions:", 0)
    pid = processID(frontmostApp())
    for (let attempt = 0; attempt < 8 && pid === target.host; attempt++) {
      await new Promise<void>(resolve => setTimeout(resolve, 30))
      pid = processID(frontmostApp())
    }
  }
  return pid === target.pid
}

export async function prepareMenuPaste(target: PasteTargetResult, count: number, isVisible: () => boolean) {
  if (typeof target === "string") return `已复制，${target}`
  const grants = await Script.requestAccess({
    cRuntime: "通过系统键盘事件发送 ⌘V，将选中的剪贴板内容粘贴到目标应用。",
  })
  if (!grants.includes("cRuntime")) return "已复制，直接粘贴需要 CAIS 的 C 运行时权限。"
  const cg = events ??= bindPasteEvents()
  let access = cg.checkAccess(postEvent)
  if (access === accessUnknown) {
    cg.requestAccess(postEvent)
    access = cg.checkAccess(postEvent)
  }
  if (access !== accessGranted) {
    return access === accessUnknown
      ? "已复制，请完成系统授权后重新双击。"
      : "已复制，系统拒绝发送按键。若已授权，请用 ⌘Q 退出 Scripting 后重开。"
  }

  const changed = "已复制，目标应用或剪贴板已变化，未自动粘贴。"
  if (await currentChangeCount() !== count) return changed
  if (!isVisible()) return
  if (!await restoreMenuTarget(target)) return changed

  // The status item runs this only after MacMenuBar.present has resolved.
  return async () => {
    if (await currentChangeCount() !== count || processID(frontmostApp()) !== target.pid || target.app.send<boolean>("isTerminated")) return changed
    return postPaste(cg, target.pid)
  }
}

function postPaste(cg: ReturnType<typeof bindPasteEvents>, pid: number) {
  // kVK_ANSI_V + kCGEventFlagMaskCommand. Never post a system-wide keystroke.
  const down = cg.create(null, 0x09, true)
  try {
    const up = cg.create(null, 0x09, false)
    try {
      if (!down || !up) return "已复制，无法创建粘贴事件。"
      cg.setFlags(down, 0x00100000)
      cg.setFlags(up, 0x00100000)
      cg.post(pid, down)
      cg.post(pid, up)
    } finally {
      up?.dispose()
    }
  } finally {
    down?.dispose()
  }
}
