import { Button, Image, MacMenuBar, MacMenuBarStatus, Script, useEffect, useRef, useState } from "scripting"
import { MacMenuBarView } from "./components/MacMenuBarView"
import { startMacClipboardMonitor } from "./services/mac_clipboard"
import { macPasteTarget, prepareMenuPaste, restoreMenuTarget, type PasteTargetResult } from "./services/mac_paste"

function pasteFailed(error: unknown) {
  console.warn("[CAIS] 自动粘贴失败", error)
  return "已复制，自动粘贴失败。请查看菜单栏脚本日志。"
}

function ClipboardStatus() {
  const open = useRef(false)
  const notice = useRef<string>()
  const canReadTarget = useRef(false)
  const hover = useRef<{ target: PasteTargetResult; time: number }>()
  const [copyCount, setCopyCount] = useState(-1)
  async function requestTargetAccess() {
    try {
      const grants = await Script.requestAccess({
        objcRuntime: "识别打开菜单栏前正在使用的应用，粘贴时切回该应用。",
      })
      canReadTarget.current = grants.includes("objcRuntime")
    } catch (error) {
      console.warn("[CAIS] 无法查询 Objective-C 授权", error)
    }
  }

  useEffect(() => { void requestTargetAccess() }, [])

  function trackPointer(inside: boolean) {
    hover.current = inside && !open.current && canReadTarget.current
      ? { target: macPasteTarget(), time: Date.now() }
      : undefined
  }

  // The status item, not the transient popover, owns the polling session.
  useEffect(() => startMacClipboardMonitor({ popoverOpen: () => open.current, onCopy: setCopyCount }), [])

  async function showClips() {
    if (open.current) return
    open.current = true
    try {
      const entry = hover.current
      hover.current = undefined
      if (!canReadTarget.current) await requestTargetAccess()
      const target = canReadTarget.current
        ? macPasteTarget(entry && Date.now() - entry.time < 2000 ? entry.target : undefined)
        : "CAIS 未获得 Objective-C 运行时权限。"
      let visible = true
      let paste: ReturnType<typeof prepareMenuPaste> | undefined
      async function finishCopy(count: number, action: "copy" | "paste", dismiss: () => void) {
        if (!visible) return
        // Switching apps may dismiss the popover without a result.
        setCopyCount(count)
        if (action === "paste") {
          paste = prepareMenuPaste(target, count, () => visible).catch(pasteFailed)
          await paste
        } else {
          await restoreMenuTarget(target).catch(error => console.warn("[CAIS] 恢复前台应用失败", error))
        }
        if (visible) dismiss()
      }
      const result = await MacMenuBar.present<"open">(
        <MacMenuBarView notice={notice.current} finishCopy={finishCopy} />, { width: 400, height: 520 },
      ).finally(() => { visible = false })
      notice.current = undefined
      if (result === "open") {
        // Run the ordinary entry independently so its window doesn't occupy the menu slot.
        void Script.run({ name: Script.name }).catch(() => { notice.current = "未能打开 CAIS，请检查脚本调用权限。" })
      } else if (paste) {
        const send = await paste
        notice.current = typeof send === "function" ? await send().catch(pasteFailed) : send
      }
    } finally {
      open.current = false
    }
  }

  return (
    <Button
      buttonStyle="plain"
      onHover={trackPointer}
      accessibilityLabel="CAIS 剪贴板"
      action={() => void showClips().catch(console.error)}
    >
      <Image systemName="doc.on.clipboard" symbolEffect={{ effect: "bounce", value: copyCount }} />
    </Button>
  )
}

MacMenuBarStatus.present(<ClipboardStatus />).catch(console.error)
