import type { CFReference, OpaqueCF } from "FFI"

// 仅在 Mac 取得 C 运行时权限后，在主线程加载原生模块。
const { borrowed, castCF, cfArrayElement, cfOut, cfString, cfType, defineFunction, out, owned } = require("FFI") as typeof import("FFI")

export type Selection = { text?: string; message?: string; secure?: boolean; method?: "复制取词" | "剪贴板翻译" }
export type CopyTarget = { sourcePid: number; hostPid: number; emptySelection?: "focus" | "pointer" }
type Element = CFReference<OpaqueCF>

// Scripting 的后台任务和 UI 共用 JS 虚拟机，后台清空微任务时可能误入主线程专用接口。
// 在主队列分段读取，给窗口绘制、键盘输入和取消请求留出执行机会。
function nextMainTurn() {
  return new Promise<void>(resolve => Thread.runInMain(() => resolve()))
}

function bindMouse() {
  const framework = "CoreGraphics"
  const type = (name: string) => cfType(defineFunction(name, { framework, returns: "size_t", parameters: [] })())
  const eventType = type("CGEventGetTypeID")
  const create = defineFunction("CGEventCreate", {
    framework, returns: owned(eventType), parameters: [borrowed(type("CGEventSourceGetTypeID"))],
  })
  const location = defineFunction("CGEventGetLocation", {
    framework, returns: "CGPoint", parameters: [borrowed(eventType)],
  })
  return { create, location }
}

let mouse: ReturnType<typeof bindMouse> | undefined
function mousePosition() {
  const { create, location } = mouse ??= bindMouse()
  const event = create(null)
  if (!event) return
  try { return location(event) } finally { event.dispose() }
}

const trusted = defineFunction("AXIsProcessTrusted", { framework: "ApplicationServices", returns: "uint8_t", parameters: [] })

function bindAccessibility() {
  const framework = "ApplicationServices"
  const ax = cfType(defineFunction("AXUIElementGetTypeID", { framework, returns: "size_t", parameters: [] })())
  const createApp = defineFunction("AXUIElementCreateApplication", { framework, returns: owned(ax), parameters: ["int32_t"] })
  const api = { framework, returns: "int32_t" } as const
  const element = borrowed(ax)
  const key = borrowed("CFStringRef")
  const slot = cfOut(owned("CFTypeRef"))
  const read = defineFunction("AXUIElementCopyAttributeValue", { ...api, parameters: [element, key, slot] })
  const readRange = defineFunction("AXUIElementCopyParameterizedAttributeValue", {
    ...api, parameters: [element, key, borrowed("CFTypeRef"), slot],
  })
  const setMessagingTimeout = defineFunction("AXUIElementSetMessagingTimeout", { ...api, parameters: [element, "float"] })
  const pid = out("int")
  const getOwner = defineFunction("AXUIElementGetPid", { ...api, parameters: [element, pid] })
  const createSystem = defineFunction("AXUIElementCreateSystemWide", { framework, returns: owned(ax), parameters: [] })
  const hitSlot = cfOut(owned(ax))
  const hitTest = defineFunction("AXUIElementCopyElementAtPosition", {
    ...api, parameters: [element, "float", "float", hitSlot],
  })
  const childrenSlot = cfOut(owned("CFArrayRef"))
  const readChildren = defineFunction("AXUIElementCopyAttributeValues", {
    ...api, parameters: [element, key, "CFIndex", "CFIndex", childrenSlot],
  })
  const getPid = defineFunction("getpid", { framework: "System", returns: "int32_t", parameters: [] })
  const equal = defineFunction("CFEqual", {
    framework: "CoreFoundation", returns: "uint8_t", parameters: [borrowed("CFTypeRef"), borrowed("CFTypeRef")],
  })
  return {
    ax, api, element, key, createApp, createSystem, setMessagingTimeout, getPid, equal,
    slot, read, readRange, pid, getOwner, hitSlot, hitTest, childrenSlot, readChildren,
  }
}

// 只复用绑定和参数类型。每次查询独立分配输出槽，释放本次取得的原生引用。
let bindings: ReturnType<typeof bindAccessibility> | undefined
function accessibility(timeout: number, debug = false) {
  const native = bindings ??= bindAccessibility()
  const { ax, slot, read, readRange, pid, getOwner } = native

  // Copy 返回值和 castCF 创建的引用分别持有所有权。
  const refs: { dispose(): void }[] = []
  function keep<T extends { dispose(): void }>(ref: T) {
    refs.push(ref)
    return ref
  }
  function dispose() {
    for (let i = refs.length - 1; i >= 0; i--) refs[i].dispose()
  }
  const deadline = Date.now() + timeout
  const selectionAttributes = debug ? new Set<string>() : undefined
  const keys = new Map<string, ReturnType<typeof cfString>>()
  function attribute(target: Element, name: string, range?: CFReference<"CFTypeRef">) {
    if (Date.now() >= deadline) return
    let attributeKey = keys.get(name)
    if (!attributeKey) {
      attributeKey = keep(cfString(name))
      keys.set(name, attributeKey)
    }
    const result = slot.allocate()
    const status = range
      ? readRange(target, attributeKey, range, result)
      : read(target, attributeKey, result)
    if (selectionAttributes && name.startsWith("AXSelectedText") && status !== -25205) {
      selectionAttributes.add(name + ":" + status)
    }
    if (status !== 0) return
    const value = result.value
    return value ? keep(value) : undefined
  }
  function related(target: Element, name: string) {
    const ref = attribute(target, name)
    return ref ? keep(castCF(ref, ax)) : undefined
  }
  function owner(target: Element) {
    const output = pid.allocate()
    return getOwner(target, output) === 0 ? output.value : 0
  }
  return {
    native, keep, dispose, deadline, selectionAttributes, attribute, related, owner,
  }
}

// 只查来源应用的标准“编辑 > 复制”，不通过菜单标题猜测其他动作。
export async function findCopyCommand(pid: number, current: () => boolean) {
  await nextMainTurn()
  if (!current()) return
  const { native, keep, dispose, attribute, related, owner, deadline } = accessibility(100)
  const { ax, api, element, key, createApp, setMessagingTimeout } = native
  function* children(parent: Element): Generator<Element, undefined> {
    const ref = attribute(parent, "AXChildren")
    if (!ref) return
    const list = keep(castCF(ref, "CFArrayRef"))
    const limit = Math.min(64, list.length)
    for (let i = 0; i < limit && Date.now() < deadline; i++) yield keep(cfArrayElement(list, i, ax))
  }
  function title(item: Element) {
    return String(attribute(item, "AXTitle")?.toJS() ?? "").trim()
  }
  try {
    const app = createApp(pid)
    if (!app) return
    setMessagingTimeout(keep(app), 0.04)
    const bar = related(app, "AXMenuBar")
    if (!bar) return
    let menu: Element | undefined
    for (const item of children(bar)) {
      if (/^(edit|编辑|編輯|編集)$/i.test(title(item))) {
        menu = children(item).next().value
        break
      }
    }
    if (!menu) return
    let slice = Date.now()
    for (const item of children(menu)) {
      if (Date.now() - slice >= 8) {
        await nextMainTurn()
        slice = Date.now()
      }
      if (!current() || Date.now() >= deadline) return
      setMessagingTimeout(item, 0.04)
      if (!/^(copy|复制|複製|拷贝|拷貝|コピー)$/i.test(title(item))) continue
      if (String(attribute(item, "AXMenuItemCmdChar")?.toJS()).toLowerCase() !== "c" ||
          attribute(item, "AXMenuItemCmdModifiers")?.toJS() !== 0 || owner(item) !== pid) continue
      const enabled = attribute(item, "AXEnabled")?.toJS()
      // null 表示系统明确禁用复制，undefined 表示没有获得可靠的菜单状态。
      if (enabled === false || enabled === 0) return null
      if (!enabled) return
      const press = defineFunction("AXUIElementPerformAction", { ...api, parameters: [element, key] })
      // 单独持有命令引用，剪贴板备份及来源校验完成后再执行。
      const command = castCF(item, ax)
      return {
        press() {
          const action = cfString("AXPress")
          try { return press(command, action) === 0 } finally { action.dispose() }
        },
        dispose() { command.dispose() },
      }
    }
  } finally {
    dispose()
  }
}

export async function readSelection(
  previousPid: number | undefined,
  foregroundPid: number | undefined,
  debug: boolean,
  isCurrent: () => boolean
): Promise<Selection | CopyTarget> {
  await nextMainTurn()
  if (!isCurrent()) return {}
  if (!trusted()) {
    return { message: "请在「系统设置 → 隐私与安全性 → 辅助功能」中允许 Scripting，回到原应用重新划词并按快捷键。" }
  }
  const { native, keep, dispose, deadline, selectionAttributes, attribute, related, owner } = accessibility(200, debug)
  const { ax, createApp, createSystem, setMessagingTimeout, getPid, equal, hitSlot, hitTest, childrenSlot, readChildren } = native
  function textForRange(target: Element, range: CFReference<"CFTypeRef">, marker = false) {
    const suffix = marker ? "TextMarkerRange" : "Range"
    const value = attribute(target, "AXStringFor" + suffix, range)?.toJS()
    if (typeof value === "string") return value
    const rich = attribute(target, "AXAttributedStringFor" + suffix, range)
    if (!rich) return
    const framework = "CoreFoundation"
    const id = defineFunction("CFAttributedStringGetTypeID", { framework, returns: "size_t", parameters: [] })()
    if (rich.typeID !== id) return
    const type = cfType(id)
    const string = defineFunction("CFAttributedStringGetString", {
      framework, returns: borrowed("CFStringRef"), parameters: [borrowed(type)],
    })(keep(castCF(rich, type)))
    return string ? keep(string).toJS() : undefined
  }
  function selectedText(target: Element) {
    const text = attribute(target, "AXSelectedText")?.toJS()
    if (typeof text === "string" && text.trim()) return text

    const range = attribute(target, "AXSelectedTextRange")
    const plain = range && textForRange(target, range)
    if (plain?.trim()) return plain
    // 网页的选区可能横跨多个文本节点，只公开文本标记范围。
    const marker = attribute(target, "AXSelectedTextMarkerRange")
    const web = marker && textForRange(target, marker, true)
    if (web?.trim()) return web
    const ranges = attribute(target, "AXSelectedTextRanges")
    if (ranges) {
      const list = keep(castCF(ranges, "CFArrayRef"))
      const parts: string[] = []
      for (let i = 0; i < list.length && Date.now() < deadline; i++) {
        const part = textForRange(target, keep(cfArrayElement(list, i, "CFTypeRef")))
        if (part?.trim()) parts.push(part)
      }
      if (parts.length) return parts.join("\n")
    }
    // 只有成功读取的空字符串才是空选区，不支持选区接口的控件仍需复制取词。
    if (text === "" || plain === "" || web === "") return ""
  }

  let slice = Date.now()
  async function yieldIfNeeded() {
    if (Date.now() - slice >= 8) {
      await nextMainTurn()
      slice = Date.now()
    }
    return isCurrent() && Date.now() < deadline
  }

  try {
    const ownPid = getPid()
    const external = foregroundPid !== ownPid ? foregroundPid : undefined
    if (previousPid && external && previousPid !== external) return {}
    let sourcePid = previousPid ?? external
    let systemFocus: Element | undefined
    // 面板已接管焦点时直接查询原应用，避免向 Scripting 自己发送同步 AX 请求。
    if (!sourcePid || external) {
      const system = createSystem()
      if (!system) return { message: "无法访问当前应用，请重新划词后再试。" }
      keep(system)
      systemFocus = related(system, "AXFocusedUIElement")
      const current = systemFocus ?? related(system, "AXFocusedApplication")
      const pid = current ? owner(current) : 0
      if (pid && pid !== ownPid) {
        if (sourcePid && sourcePid !== pid) return {}
        sourcePid = pid
      } else {
        systemFocus = undefined
      }
    }
    if (!sourcePid || sourcePid <= 0 || sourcePid === ownPid) {
      if (debug) console.log("[Translator] AX 未定位到外部来源应用")
      return {}
    }
    const app = createApp(sourcePid)
    if (!app) return {}
    keep(app)
    setMessagingTimeout(app, 0.04)
    const focus = systemFocus ?? related(app, "AXFocusedUIElement")
    const seen: Element[] = []
    let emptySelection: CopyTarget["emptySelection"]
    async function probe(start: Element | undefined, depthLimit = 5): Promise<Selection | undefined> {
      let target = start
      for (let depth = 0; target && depth < depthLimit; depth++) {
        if (!await yieldIfNeeded()) break
        const node = target
        if (owner(node) !== sourcePid || equal(app, node) || seen.some(item => equal(item, node))) break
        seen.push(node)
        setMessagingTimeout(node, 0.04)
        if (attribute(node, "AXSubrole")?.toJS() === "AXSecureTextField") {
          return { message: "不读取密码框中的内容。", secure: true }
        }
        const text = selectedText(node)
        if (text) return { text }
        if (node === focus && text === "") emptySelection = "focus"
        if (depth + 1 < depthLimit) target = related(node, "AXParent")
      }
    }
    async function probeChildren(container: Element, name: "AXChildren" | "AXSelectedChildren") {
      if (!await yieldIfNeeded() || owner(container) !== sourcePid) return
      const output = childrenSlot.allocate()
      if (readChildren(container, keep(cfString(name)), 0, 8, output) !== 0) return
      const children = output.value
      if (!children) return
      keep(children)
      for (let index = 0; index < children.length && Date.now() < deadline; index++) {
        const child = keep(cfArrayElement(children, index, ax))
        const result = await probe(child, 1)
        if (result) return result
      }
    }
    const focused = await probe(focus)
    if (focused) return focused

    // 消息、文档等可选文本与键盘焦点经常位于两个分支。只在来源应用内命中鼠标位置。
    let hitStatus: number | undefined
    let hitRole: unknown
    if (await yieldIfNeeded()) {
      const point = mousePosition()
      const hit = hitSlot.allocate()
      if (point) hitStatus = hitTest(app, point.x, point.y, hit)
      if (hitStatus === 0) {
        const node = hit.value
        if (node && owner(keep(node)) === sourcePid) {
          // 聊天输入框可能是空选区，但鼠标实际选中的是另一处消息。
          emptySelection = emptySelection && focus && equal(focus, node) ? "pointer" : undefined
          const pointed = await probe(node)
          if (pointed) return pointed
          hitRole = attribute(node, "AXRole")?.toJS()
          // 命中消息容器时，只查选中项和当前容器的直接子项，不遍历窗口或读取 AXValue。
          const selected = await probeChildren(node, "AXSelectedChildren")
          if (selected) return selected
          if (hitRole === "AXGroup" || hitRole === "AXRow" || hitRole === "AXCell") {
            const nested = await probeChildren(node, "AXChildren")
            if (nested) return nested
          }
        }
      }
    }
    if (!isCurrent()) return {}
    const window = await probe(related(app, "AXFocusedWindow") ?? related(app, "AXMainWindow"))
    if (window) return window
    const timedOut = Date.now() >= deadline
    if (selectionAttributes) console.log("[Translator] AX 未返回选区", { hitStatus, hitRole, timedOut, nodes: seen.length, supported: [...selectionAttributes] })
    // 深层遍历超时不代表没有选区；尚未检查焦点控件时则不能贸然复制。
    if (timedOut && !seen.length) return {}
    return { sourcePid, hostPid: ownPid, emptySelection: timedOut ? undefined : emptySelection }
  } finally {
    dispose()
  }
}
