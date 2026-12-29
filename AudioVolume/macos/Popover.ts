import { createObjectScope, createViewMount, getClass, NSView, type NSObject, type CGSize } from "AppKit"
import type { DisplayRow } from "../shared/types"

// Scripting clamps the initial presentation. The mounted NSPopover uses the actual content height.
export function menuHeight(rows: number, warning = false, transportOnly = 0) {
  const content = 94 + rows * 85 + Math.max(0, rows - 1) - transportOnly * 33
  return Math.min(520, content + (warning ? 56 : 0))
}

export function panelHeight(rows: DisplayRow[], warning: boolean) {
  return menuHeight(rows.length, warning, rows.filter(r => !r.processes.length).length)
}

// MacMenuBar exposes the initial size only. Observe before presenting and
// identify our popover by an NSView mounted inside this particular script.
export function preparePopover(initialHeight: number) {
  let resources: ReturnType<typeof createObjectScope> | undefined
  try {
    const scope = createObjectScope()
    resources = scope
    return scope.run(() => {
      const marker = new NSView()
      const mount = createViewMount(marker)
      const center = getClass("NSNotificationCenter").send<NSObject>("defaultCenter")
      const workspace = getClass("NSWorkspace").send<NSObject>("sharedWorkspace")
      const reduceMotion = workspace.send<boolean>("accessibilityDisplayShouldReduceMotion")
      let target = initialHeight
      let popover: NSObject | undefined
      const tokens: NSObject[] = []
      let timer: number | undefined
      let disposed = false
      let shown!: (didShow: boolean) => void
      const visible = new Promise<boolean>(resolve => { shown = resolve })

      function stopObserving() {
        for (const token of tokens.splice(0)) center.send("removeObserver:", token)
      }

      function resize(height: number) {
        if (disposed || !Number.isFinite(height) || height === target) return
        // A late battery label or separator can change the measurement by
        // a few points. Land on the new size without restarting the clock.
        const adjust = timer != null && Math.abs(target - height) <= 12
        target = height
        if (adjust) return
        if (timer != null) clearTimeout(timer)
        timer = undefined
        const pop = popover
        if (!pop) return
        try {
          const size = scope.run(() => pop.send<CGSize>("contentSize"))
          if (size.height === height) return
          const start = Date.now()
          const duration = reduceMotion || Math.abs(height - size.height) <= 2 ? 0 : 170
          let last = size.height
          // Schedule against absolute deadlines. Native layout time should
          // not be added to every frame interval, even after a slow frame.
          function tick() {
            timer = undefined
            if (disposed || !pop) return
            try {
              const t = duration ? Math.min(1, Math.max(0, Date.now() - start) / duration) : 1
              const next = Math.round(size.height + (target - size.height) * t * t * (3 - 2 * t))
              if (next !== last) {
                const shown = scope.run(() => {
                  if (!pop.send<boolean>("isShown")) return false
                  pop.send("setContentSize:", {width: size.width, height: next})
                  return true
                })
                if (!shown) return
                last = next
              }
              if (next !== target) {
                const elapsed = Math.max(0, Date.now() - start)
                const deadline = Math.min(duration, (Math.floor(elapsed / 16) + 1) * 16)
                timer = setTimeout(tick, Math.max(1, deadline - elapsed))
              }
            } catch { /* Closing the host also invalidates its native handles. */ }
          }
          tick()
        } catch { /* Keep the scrollable layout if native sizing is unavailable. */ }
      }

      // The host clamps the initial size to 180 pt. Apply the real size
      // before presentation, and verify it once the host finishes layout.
      for (const name of ["NSPopoverWillShowNotification", "NSPopoverDidShowNotification"]) {
        const token = center.send<NSObject>("addObserverForName:object:queue:usingBlock:",
          name, null, null, (note: NSObject) => {
            if (disposed || popover) return
            try {
              scope.run(() => {
                const pop = note.send<NSObject>("object")
                const root = pop.send<NSObject>("contentViewController").send<NSView>("view")
                if (!marker.isDescendantOf(root)) return
                const size = pop.send<CGSize>("contentSize")
                if (size.height !== target) pop.send("setContentSize:", {width: size.width, height: target})
                if (name === "NSPopoverDidShowNotification") {
                  popover = pop
                  shown(true)
                  stopObserving()
                }
              })
            } catch { /* Ignore detached or unrelated popovers. */ }
          })
        tokens.push(token)
      }
      return {
        mount, resize, visible, reduceMotion,
        dispose() {
          disposed = true
          shown(false)
          if (timer != null) clearTimeout(timer)
          try { scope.run(stopObserving) } finally {
            try { mount.dispose() } finally { scope.dispose() }
          }
        },
      }
    })
  } catch {
    resources?.dispose()
    return undefined
  }
}
