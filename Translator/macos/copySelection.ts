import { requestMacAccess } from "./access"
import type { NSObject } from "Foundation"
import type { CopyTarget, Selection } from "./selection"
import type { PanelSettings } from "./panelSession"

// 使用独立的事件源，避免把唤起浮窗时仍按住的 Option 等修饰键带入复制操作。
function sendCopy(pid: number) {
  const { borrowed, defineFunction, owned } = require("FFI") as typeof import("FFI")
  const framework = "CoreGraphics"
  const allowed = defineFunction("CGPreflightPostEventAccess", { framework, returns: "bool", parameters: [] })
  if (!allowed()) return false
  const ref = borrowed("CFTypeRef")
  const createSource = defineFunction("CGEventSourceCreate", {
    framework, returns: owned("CFTypeRef"), parameters: ["int32_t"],
  })
  const createKey = defineFunction("CGEventCreateKeyboardEvent", {
    framework, returns: owned("CFTypeRef"), parameters: [ref, "uint16_t", "bool"],
  })
  const flags = defineFunction("CGEventSetFlags", { framework, returns: "void", parameters: [ref, "uint64_t"] })
  const post = defineFunction("CGEventPostToPid", { framework, returns: "void", parameters: ["int32_t", ref] })
  const source = createSource(-1) // kCGEventSourceStatePrivate
  if (!source) return false
  let down: ReturnType<typeof createKey> = null
  let up: ReturnType<typeof createKey> = null
  try {
    down = createKey(source, 0x08, true) // kVK_ANSI_C
    up = createKey(source, 0x08, false)
    if (!down || !up) return false
    flags(down, 0x00100000) // kCGEventFlagMaskCommand
    flags(up, 0x00100000)
    post(pid, down)
    post(pid, up)
    return true
  } finally {
    up?.dispose()
    down?.dispose()
    source.dispose()
  }
}

const wait = (ms: number) => new Promise<void>(resolve => setTimeout(() => resolve(), ms))

function protectedItem(item: Pasteboard.Item) {
  const types = Object.keys(item)
  return !types.length || types.some(type => /^org\.nspasteboard\.(Concealed|Transient)Type$/i.test(type))
}

let workspace: NSObject | undefined

export function frontmostPid() {
  try {
    if (!workspace) {
      const { getClass } = require("AppKit") as typeof import("AppKit")
      workspace = getClass("NSWorkspace").send<NSObject>("sharedWorkspace")
    }
    return workspace.send<NSObject | null>("frontmostApplication")?.send<number>("processIdentifier")
  } catch {
    return undefined
  }
}

async function capture(target: CopyTarget, knownSource: boolean, current: () => boolean, settings: PanelSettings): Promise<Selection> {
  const { defineFunction } = require("FFI") as typeof import("FFI")
  const secure = defineFunction("IsSecureEventInputEnabled", { framework: "Carbon", returns: "uint8_t", parameters: [] })
  if (secure()) return { secure: true, message: "安全输入期间不执行复制取词。" }
  const grants = await requestMacAccess({
    clipboard: "无法直接读取选区时暂存并恢复剪贴板，或按设置使用剪贴板翻译。",
    objcRuntime: "定位选中文字的来源窗口。",
  })
  if (!grants.includes("clipboard") || !grants.includes("objcRuntime")) {
    return { message: "系统未提供选区。请允许 Translator 使用剪贴板和 Objective-C 运行时，或手动输入。" }
  }
  function matchesTarget() {
    const pid = frontmostPid()
    return pid === target.sourcePid || (knownSource && pid === target.hostPid)
  }

  function skip(reason: string): Selection {
    if (settings.showLogs) console.log("[Translator] 复制取词", { reason })
    return {}
  }

  async function readOriginal(items: Pasteboard.Item[], version: number): Promise<Selection> {
    if (!items.length || items.some(item => "public.file-url" in item) ||
        !current() || !matchesTarget() || secure() || await Pasteboard.changeCount !== version) return {}
    const text = await Pasteboard.getString()
    if (!text?.trim() || await Pasteboard.changeCount !== version || !current() || !matchesTarget() || secure()) return {}
    return { text, method: "剪贴板翻译" }
  }

  if (!current() || !matchesTarget()) return skip("来源应用已变化")
  const { findCopyCommand } = require("./selection") as typeof import("./selection")
  const command = await findCopyCommand(target.sourcePid, current).catch(() => undefined)
  let before: number
  let saved: Pasteboard.Item[]
  let pressed = false
  try {
    if (!current() || !matchesTarget() || secure()) return skip("焦点或安全输入状态变化")
    before = await Pasteboard.changeCount
    const count = await Pasteboard.numberOfItems
    const items = count ? await Pasteboard.getItems() : []
    if (!items || items.length !== count || items.some(protectedItem)) return skip("无法安全备份剪贴板")
    // 焦点和鼠标指向同一空选区，或空选区且标准复制命令明确禁用，才跳过复制探测。
    if (settings.autoClipboard && !command &&
        (target.emptySelection === "pointer" || (target.emptySelection === "focus" && command === null))) {
      return readOriginal(items, before)
    }
    saved = items
    if (await Pasteboard.changeCount !== before || !current() || !matchesTarget() || secure()) return skip("复制前状态变化")
    pressed = command?.press() ?? false
    if (!pressed && !sendCopy(target.sourcePid)) {
      return { message: "无法发送复制命令，请检查 Scripting 的辅助功能权限。" }
    }
  } finally {
    command?.dispose()
  }

  // 选区不明确时保留慢复制的等待窗口，但将每次跨进程查询计入耗时。
  const started = Date.now()
  const deadline = started + 360
  let retryKey = pressed
  for (;;) {
    await wait(Math.max(0, Math.min(12, deadline - Date.now())))
    const copied = await Pasteboard.changeCount
    if (!matchesTarget()) return skip("复制期间切换了应用")
    if (copied === before) {
      if (Date.now() >= deadline) break
      // 有的自绘控件只处理键盘事件，菜单返回成功却没有写入。
      if (retryKey && Date.now() - started >= 120 && current() && !secure()) {
        retryKey = false
        sendCopy(target.sourcePid)
      }
      continue
    }
    // 部分应用会先清空再写入。
    if (Date.now() < deadline && await Pasteboard.numberOfItems === 0) continue
    try {
      if (!current() || secure()) return {}
      const items = await Pasteboard.getItems()
      if (!items?.length || items.some(item => protectedItem(item) || "public.file-url" in item)) return skip("不是可读取的文本选区")
      const text = items.length === 1 ? await Pasteboard.getString() : (await Pasteboard.getStrings())?.join("\n")
      if (!text?.trim() || await Pasteboard.changeCount !== copied || !current() || !matchesTarget()) return skip("文字为空或剪贴板再次变化")
      return { text, method: "复制取词" }
    } finally {
      // 只恢复本次复制，不能覆盖读取期间用户主动复制的新内容。
      if (await Pasteboard.changeCount === copied && matchesTarget()) {
        try {
          await Pasteboard.setItems(saved, { localOnly: true })
        } catch {
          console.warn("[Translator] 剪贴板恢复失败")
        }
      }
    }
  }
  if (settings.autoClipboard) return readOriginal(saved, before)
  return skip(pressed ? "复制菜单和快捷键均未写入" : "复制快捷键未写入")
}

// 不让连续快捷键把尚未恢复的临时内容备份为原剪贴板。
let pending: Promise<void> = Promise.resolve()

export function finishPendingCopy() {
  return pending
}

export function copySelectedText(target: CopyTarget, knownSource: boolean, current: () => boolean, settings: PanelSettings) {
  const result = pending.then<Selection>(async () => {
    if (!current()) return {}
    try {
      return await capture(target, knownSource, current, settings)
    } catch (error) {
      console.warn("[Translator] 复制取词异常", { code: (error as { code?: string })?.code })
      return { message: "复制取词失败，请检查 Scripting 的辅助功能和剪贴板权限，或手动输入。" }
    }
  })
  pending = result.then(() => {})
  return result
}
