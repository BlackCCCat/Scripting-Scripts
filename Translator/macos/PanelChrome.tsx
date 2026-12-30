import { Button, HStack, Image, NSViewRepresentable, Text, useEffect, useRef, useState } from "scripting"
import type { NSButton } from "AppKit"
import type { CGRect, NSObject, NSRange } from "Foundation"

// AppKit 只能在 Mac 入口加载，避免构建工具将原生模块提升到 iOS 启动路径。
const AppKit = require("AppKit") as typeof import("AppKit")
const cornerRadius = 22
export const supportsGlass = Number.parseInt(Device.systemVersion, 10) >= 26 && !!AppKit.NSGlassEffectView

export const panelShape = { type: "rect", cornerRadius } as const

export function panelBackground(transparency: number) {
  if (!supportsGlass) return "regularMaterial" as const
  return (
    <NSViewRepresentable
      opacity={1 - transparency / 100}
      makeNSView={() => {
        const view = new AppKit.NSGlassEffectView()
        view.cornerRadius = cornerRadius
        return view
      }}
      sizeThatFits={({ width, height }) => ({ width: width ?? 0, height: height ?? 0 })}
    />
  )
}

const heightKey = "translator:mac:panelHeight"
const resizableMask = 1 << 3 // NSWindowStyleMaskResizable

export function createPanelWindow(available: { width: number; height: number }) {
  const width = Math.min(490, available.width)
  const minHeight = Math.min(280, available.height)
  const maxHeight = available.height
  const stored = Storage.get<number>(heightKey)
  const preferred = typeof stored === "number" && Number.isFinite(stored)
    ? Math.min(maxHeight, Math.max(minHeight, stored))
    : undefined
  let header = 0
  let content = 0
  let editorHeight = 0
  let timer: number | undefined
  let manual = false

  function fit() {
    timer = undefined
    const window = panel.current
    if (!window || manual || !header || !content) return
    try {
      if (window.send<boolean>("inLiveResize")) return
      const frame = window.send<CGRect>("frame")
      const screen = window.send<NSObject | null>("screen")?.send<CGRect>("visibleFrame")
      if (!screen || !Number.isFinite(frame?.height) || !Number.isFinite(screen.height)) return
      const limit = Math.min(maxHeight, screen.height)
      const natural = Math.ceil(header + Math.max(editorHeight, content))
      const autoHeight = Math.min(natural, Math.floor(limit * 0.8))
      const height = Math.min(limit, Math.max(preferred ?? minHeight, autoHeight))
      if (Math.abs(frame.height - height) < 1) return
      // 无边框面板的 frame 即内容区域。固定顶边，底边触及 Dock 时再向上移动。
      const y = Math.max(screen.y, Math.min(frame.y + frame.height - height, screen.y + screen.height - height))
      window.send("setFrame:display:", { ...frame, y, height }, true)
    } catch {
      manual = true
      console.warn("[Translator] 无法自动调整浮窗高度，保留手动缩放。")
    }
  }

  function scheduleFit() {
    if (!manual && panel.current && timer == null) timer = setTimeout(fit, 50)
  }

  const panel = {
    current: null as NSObject | null,
    onFocus: undefined as (() => void) | undefined,
    width, height: preferred ?? Math.min(410, maxHeight), minHeight, maxHeight,
    scheduleFit,
    measure(part: "header" | "content", value: number, editing = false) {
      if (!Number.isFinite(value) || value <= 0 || value === (part === "header" ? header : content)) return
      if (part === "header") header = value
      else {
        content = value
        if (editing) editorHeight = value
      }
      scheduleFit()
    },
    didResize(window: NSObject) {
      const value = Math.round(window.send<CGRect>("frame").height)
      if (value < minHeight || value > maxHeight || !Number.isFinite(value)) return
      manual = true
      Storage.set(heightKey, value)
    },
    detach() {
      if (timer != null) clearTimeout(timer)
      timer = undefined
      panel.current = null
    },
  }
  return panel
}

export type PanelWindow = ReturnType<typeof createPanelWindow>

// AppKit 可能把空输入框的焦点移交给重建后的文本框，只收起这次回填产生的全选。
export function collapseAutofillSelection(panel: PanelWindow, text: string) {
  try {
    const editor = panel.current?.send<NSObject | null>("firstResponder")
    if (!editor?.send<boolean>("isKindOfClass:", AppKit.getClass("NSTextView")) || editor.send<boolean>("hasMarkedText")) return
    const range = editor.send<NSRange>("selectedRange")
    if (range.location === 0 && range.length === text.length && editor.send("string") === text) {
      editor.send("setSelectedRange:", { location: 0, length: 0 })
    }
  } catch {
    // 未开放原生编辑器时仍由 TextField 的 autofocus 控制焦点。
  }
}

function enableResizing(window: NSObject, panel: PanelWindow) {
  const mask = window.send<number>("styleMask")
  if (!(mask & resizableMask)) window.send("setStyleMask:", mask + resizableMask)
  window.send("setContentMinSize:", { width: panel.width, height: panel.minHeight })
  window.send("setContentMaxSize:", { width: panel.width, height: panel.maxHeight })
}

// 在文本控件当前选区插入换行，保留光标位置、撤销记录和输入法组词。
export function handleReturn(panel: PanelWindow, submit: () => void): "handled" | "ignored" {
  const window = panel.current
  if (!window) return "ignored"
  try {
    const editor = window.send<NSObject | null>("firstResponder")
    const event = window.send<NSObject | null>("currentEvent")
    if (!editor || !event || editor.send<boolean>("hasMarkedText")) return "ignored"
    if (event.send<number>("modifierFlags") & AppKit.NSEventModifierFlags.shift) {
      editor.send("insertNewlineIgnoringFieldEditor:", null)
      return "handled"
    }
  } catch {
    return "ignored"
  }
  submit()
  return "handled"
}

function TitleDragArea({ panel, pinned }: { panel: PanelWindow; pinned: boolean }) {
  const handle = useRef<NSButton | null>(null)
  const unsubscribe = useRef<(() => void) | undefined>(undefined)
  useEffect(() => {
    // makeNSView 返回时视图可能还没加入窗口。只配置本面板，不使用应用的 keyWindow。
    let timer: number | undefined
    const remove: (() => void)[] = []
    function attach(attempt: number) {
      const window = handle.current?.window
      if (!window) {
        if (attempt < 20) timer = setTimeout(() => attach(attempt + 1), 25)
        return
      }
      panel.current = window
      window.send("setHidesOnDeactivate:", false)
      window.send("setLevel:", pinned ? 3 : 0) // NSFloatingWindowLevel / NSNormalWindowLevel
      try {
        const center = AppKit.getClass("NSNotificationCenter").send<NSObject>("defaultCenter")
        function observe(name: string, action: () => void) {
          const token = center.send<NSObject>("addObserverForName:object:queue:usingBlock:", name, window, null, action)
          remove.push(() => center.send("removeObserver:", token))
        }
        observe("NSWindowDidBecomeKeyNotification", () => panel.onFocus?.())
        observe("NSWindowDidEndLiveResizeNotification", () => panel.didResize(window))
      } catch {
        console.warn("[Translator] 无法完整监听浮窗通知。")
      }
      try {
        enableResizing(window, panel)
        panel.scheduleFit()
      } catch (error) {
        console.warn("[Translator] 浮窗无法开启边缘缩放", error)
      }
    }
    attach(0)
    return () => {
      if (timer != null) clearTimeout(timer)
      for (const stop of remove) stop()
      panel.detach()
    }
  }, [pinned])
  return (
    <NSViewRepresentable
      makeNSView={() => {
        // 只接收标题区的鼠标按下事件，由窗口服务器接管整个拖动过程。
        const button = new AppKit.NSButton()
        handle.current = button
        button.transparent = true
        button.refusesFirstResponder = true
        button.toolTip = "拖动窗口"
        button.sendActionOn(AppKit.NSEventMask.leftMouseDown)
        unsubscribe.current = button.on("action", () => {
          const window = button.window
          const event = window?.send<NSObject | null>("currentEvent")
          if (!window || !event || event.send<number>("type") !== 1) return // NSEventTypeLeftMouseDown
          window.send("setMovable:", true)
          window.send("performWindowDragWithEvent:", event)
        })
        return button
      }}
      sizeThatFits={({ width, height }) => ({ width: width ?? 0, height: height ?? 0 })}
      dismantleNSView={() => {
        unsubscribe.current?.()
        handle.current = null
        panel.detach()
      }}
    />
  )
}

export function PanelTitle({ floating, panel }: { floating: boolean; panel: PanelWindow }) {
  const [pinned, setPinned] = useState(true)
  return (
    <HStack spacing={6}>
      <HStack
        spacing={8}
        frame={{ maxWidth: "infinity", minHeight: 32, alignment: "leading" }}
        overlay={floating ? <TitleDragArea panel={panel} pinned={pinned} /> : undefined}
      >
        <Image systemName="translate" foregroundStyle="accentColor" font="title3" />
        <Text font="headline" lineLimit={1}>翻译</Text>
      </HStack>
      {floating ? (
        <Button
          title={pinned ? "取消置顶" : "置顶"}
          help={pinned ? "取消置顶" : "置顶"}
          systemImage={pinned ? "pin.fill" : "pin"}
          foregroundStyle={pinned ? "accentColor" : "secondaryLabel"}
          labelStyle="iconOnly"
          buttonStyle="borderless"
          action={() => setPinned(!pinned)}
        />
      ) : null}
    </HStack>
  )
}
