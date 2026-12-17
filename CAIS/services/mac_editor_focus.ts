import { getClass, type NSObject, type NSView } from "AppKit"

function editorView(window: NSObject) {
  const root = window.send<NSView | null>("contentView")
  const views = root ? [root] : []
  const webView = getClass("WKWebView")
  while (views.length) {
    const view = views.pop()!
    if (view.hidden) continue
    if (view.send<boolean>("isKindOfClass:", webView)) return view
    views.push(...view.subviews)
  }
}

// Capture the popover before mounting Editor. Never target an existing web view
// or look up a different key window after Monaco finishes loading.
export function prepareMenuEditorFocus() {
  try {
    const app = getClass("NSApplication").send<NSObject>("sharedApplication")
    const window = app.send<NSObject | null>("keyWindow")
    if (!window || editorView(window)) return
    return {
      focus() {
        if (!window.send<boolean>("isKeyWindow")) return
        const view = editorView(window)
        if (!view || !window.send<boolean>("makeFirstResponder:", view)) return
        view.send("evaluateJavaScript:completionHandler:",
          `document.querySelector('.monaco-editor [role="textbox"]')?.focus()`, null)
      },
      release() {
        // Resign before removing the web view, only if it still owns keyboard input.
        try {
          if (!window.send<boolean>("isKeyWindow")) return
          const view = editorView(window)
          const responder = window.send<NSView | null>("firstResponder")
          if (view && responder?.send<boolean>("isKindOfClass:", getClass("NSView")) && responder.isDescendantOf(view)) {
            window.send("makeFirstResponder:", null)
          }
        } catch (error) {
          console.warn("[CAIS] 释放编辑器焦点失败", error)
        }
      },
    }
  } catch {
    // Editing is still available if Objective-C access is disabled.
    return
  }
}
