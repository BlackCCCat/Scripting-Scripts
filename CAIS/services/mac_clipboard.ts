import { AppEvents, Script } from "scripting"
import { addClipFromPayload } from "../storage/clip_repository"
import { resetDatabaseConnection } from "../storage/database"
import { loadSettings } from "../storage/settings_store"
import { currentChangeCount, MAC_PASTEBOARD_COUNT_KEY, readPasteboardPayload } from "./pasteboard_adapter"

// A window can switch databases while the menu bar session stays alive.
let lastCloudSync: boolean | undefined

export function loadMacClipboardSettings() {
  const settings = loadSettings()
  if (lastCloudSync !== undefined && lastCloudSync !== settings.iCloudSync) resetDatabaseConnection()
  lastCloudSync = settings.iCloudSync
  return settings
}

// macOS has no Pasteboard change callbacks. Poll the counter, not the contents.
export function startMacClipboardMonitor(options: {
  home?: boolean
  popoverOpen?: () => boolean
  onCopy?: (count: number) => void
} = {}) {
  let stopped = false
  let timer: number | undefined
  let observed = -1
  let settings = loadMacClipboardSettings()
  let failed = false
  let active = true
  let selected = true
  const onPhase = (phase: string) => { active = phase === "active" }
  if (!options.popoverOpen) AppEvents.scenePhase.addListener(onPhase)
  const removeHomeListener = options.home ? Script.onHomeTabEvent?.((event) => {
    selected = event !== "deselected"
  }) : undefined

  function canCapture() {
    return settings.macBackgroundCapture !== false || (options.popoverOpen?.() ?? (active && selected))
  }

  async function check() {
    const count = await currentChangeCount()
    if (stopped || count === observed) return
    settings = loadMacClipboardSettings()
    // A different CAIS window may have handled this copy first.
    const handled = Storage.get<number>(MAC_PASTEBOARD_COUNT_KEY) === count
    const notify = observed >= 0 ? options.onCopy : undefined
    if (!canCapture() || handled || (!settings.captureText && !settings.captureImages)) {
      observed = count
      if (handled) notify?.(count)
      return
    }

    // Self-writes are identified by change count on Mac, not by matching the text.
    const payload = await readPasteboardPayload({
      includeSelfWrites: true,
      captureText: settings.captureText,
      captureImages: settings.captureImages,
    })
    if (stopped || (payload && payload.sourceChangeCount !== count) || await currentChangeCount() !== count) return
    // Other windows, Home and the menu bar can observe the same change during the read.
    if (stopped || !canCapture() || !payload) {
      observed = count
      return
    }
    if (Storage.get<number>(MAC_PASTEBOARD_COUNT_KEY) === count) {
      observed = count
      notify?.(count)
      return
    }
    Storage.set(MAC_PASTEBOARD_COUNT_KEY, count)
    try {
      await addClipFromPayload(payload, settings)
      observed = count
    } catch (error) {
      if (Storage.get<number>(MAC_PASTEBOARD_COUNT_KEY) === count) Storage.remove(MAC_PASTEBOARD_COUNT_KEY)
      throw error
    }
    if (!stopped) notify?.(count)
  }

  async function tick() {
    try {
      await check()
      failed = false
    } catch {
      if (!failed) console.warn("[CAIS] Mac 剪贴板采集失败，请检查剪贴板权限及数据目录。")
      failed = true
    }
    if (!stopped) timer = setTimeout(tick, failed ? 5000 : settings.monitorIntervalMs)
  }

  void tick()
  return () => {
    stopped = true
    if (!options.popoverOpen) AppEvents.scenePhase.removeListener(onPhase)
    removeHomeListener?.()
    if (timer !== undefined) clearTimeout(timer)
  }
}
