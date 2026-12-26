import { AppEvents, type ScenePhase } from "scripting"
import { debugLog } from "../core/debug"
import { retainKeepAlive } from "../utils/keepalive"
import { loadIdleSettings } from "./idle"

// Pairing has a temporary lease even when long-running tunnel keep-alive is off.
export async function startPairingBackground() {
  let mode = loadIdleSettings().keepAliveMode
  let active = await retainKeepAlive("pairing", mode)
  if (!active && mode === "location") {
    mode = "audio"
    active = await retainKeepAlive("pairing", mode)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  async function snapshot(event: string) {
    try {
      const state = await BackgroundKeeper.getState()
      const resource = state.modeStates?.[mode]
      debugLog("keepalive", "pairing", event, state.requestedMode, state.activeModes,
        resource?.status ?? state.status, resource?.lastFailure ?? (mode === "audio" ? state.lastFailure : null) ?? "")
    } catch { debugLog("keepalive", "pairing", event, "state unavailable") }
  }
  function phaseChanged(phase: ScenePhase) {
    if (phase === "inactive") return
    void snapshot(phase)
    if (phase === "background") {
      if (timer !== undefined) clearTimeout(timer)
      const start = Date.now()
      timer = setTimeout(() => {
        debugLog("keepalive", "pairing", "5s timer elapsed (ms)", Date.now() - start)
      }, 5000)
    }
  }
  void snapshot("ready")
  AppEvents?.scenePhase.addListener(phaseChanged)
  return {
    active,
    stopObserving() {
      AppEvents?.scenePhase.removeListener(phaseChanged)
      if (timer !== undefined) clearTimeout(timer)
    },
  }
}
