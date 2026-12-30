import { copySelectedText, finishPendingCopy, frontmostPid } from "./copySelection"
import type { Selection } from "./selection"

const settingsKey = "translator:mac:panelSettings"
export type PanelSettings = {
  showLogs: boolean
  autoClipboard: boolean
  transparency: number
}

function loadSettings(): PanelSettings {
  const saved = Storage.get<PanelSettings>(settingsKey)
  return {
    showLogs: saved?.showLogs === true,
    autoClipboard: saved?.autoClipboard === true,
    transparency: typeof saved?.transparency === "number" && Number.isFinite(saved.transparency)
      ? Math.max(0, Math.min(70, saved.transparency)) : 0,
  }
}

export function createPanelSession(canUseFFI: boolean, floating: boolean) {
  let revision = 0
  let startupLine: string | undefined
  let captureLine: string | undefined
  const session = {
    settings: loadSettings(),
    logs: [] as string[],
    onLogs: undefined as ((logs: string[]) => void) | undefined,
    save(settings: PanelSettings) {
      session.settings = settings
      Storage.set(settingsKey, settings)
      if (!settings.showLogs && session.logs.length) {
        startupLine = undefined
        captureLine = undefined
        session.logs = []
        session.onLogs?.([])
      }
    },
    log(message: string, info?: Record<string, unknown>) {
      if (!session.settings.showLogs) return
      const engine = info?.engineName ? String(info.engineName) + " · " : ""
      const time = typeof info?.elapsedMs === "number" ? " · " + info.elapsedMs + " ms" : ""
      const line = engine + message + time
      console.log("[Translator] " + line)
      // 多引擎会很快刷满六行，单独保留窗口启动和最近一次取词耗时。
      if (info?.startup) startupLine = line
      if (info?.capture) captureLine = line
      const pinned = [captureLine, startupLine].filter((item): item is string => !!item)
      const recent = [line, ...session.logs].filter(item => !pinned.includes(item))
      session.logs = [...recent.slice(0, 6 - pinned.length), ...pinned]
      session.onLogs?.(session.logs)
    },
    cancel() { revision++ },
    close() {
      session.cancel()
      // 不等待尚未完成的选区查询，但已派发的复制需要在 Script.exit 前恢复。
      return finishPendingCopy()
    },
    capture(trigger: string, previousPid?: number) {
      const id = ++revision
      const current = () => id === revision
      const started = Date.now()
      const settings = session.settings
      const foreground = floating ? frontmostPid() : undefined
      const task: Promise<Selection> = canUseFFI
        ? captureSelection(previousPid, foreground, settings, current)
        : Promise.resolve({ message: "请允许 Translator 使用 C 运行时，再重新划词。" })
      return task.then(result => {
        if (!current()) return
        const status = result.text ? result.method ?? "辅助功能取词" :
          result.secure ? "安全输入" : result.message ? "取词不可用" : "未选中文字"
        session.log(trigger + " · " + status, { elapsedMs: Date.now() - started, capture: true })
        return result
      })
    },
  }
  return session
}

export type PanelSession = ReturnType<typeof createPanelSession>

async function captureSelection(
  previousPid: number | undefined,
  foreground: number | undefined,
  settings: PanelSettings,
  current: () => boolean
): Promise<Selection> {
  try {
    const { readSelection } = require("./selection") as typeof import("./selection")
    const selection = await readSelection(previousPid, foreground, settings.showLogs, current)
    if (!current()) return {}
    if (!("sourcePid" in selection)) return selection
    const knownSource = previousPid === selection.sourcePid || foreground === selection.sourcePid
    return await copySelectedText(selection, knownSource, current, settings)
  } catch {
    return { message: "无法读取选区，请检查 Scripting 的辅助功能权限，或复制文字后手动粘贴翻译。" }
  }
}
