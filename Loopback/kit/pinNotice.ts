import * as Scripting from "scripting"
import { pairingDisplayName } from "../core/bonjour"
import { tx } from "../core/i18n"
import { debugLog } from "../core/debug"
import { createPairingActivity, pairingActivityName, type PairingActivityState } from "../live_activity"

const { LiveActivity, Notification } = Scripting
const activityKey = "loopback.pairing.activityID"
const empty: PairingActivityState = { title: "", pin: "" }

export function pinHint() {
  const name = pairingDisplayName()
  return tx(
    `打开「设置 → 隐私与安全性 → 开发者模式」，选择「与 ${name} 配对」。部分版本在「开发者 → 配对」。先输入设备密码，再输入 PIN。`,
    `Open Settings → Privacy & Security → Developer Mode and select Pair with ${name}. On some versions, look under Developer → Pairing. Enter your passcode, then the PIN.`,
  )
}

async function endActivity(activity: Scripting.LiveActivity<PairingActivityState>) {
  const id = activity.activityId
  try {
    const ended = await activity.end(empty, {dismissTimeInterval: 0})
    if (ended && id && Storage.get(activityKey) === id) Storage.remove(activityKey)
    if (!ended) debugLog("pin", "Live Activity end failed")
    return ended
  } catch {
    debugLog("pin", "Live Activity end unavailable")
    return false
  }
}

// Only the activity ID survives a script interruption. Never persist the PIN.
async function closePrevious() {
  const id = Storage.get<string>(activityKey)
  if (!id || !LiveActivity?.from) return
  const previous = await LiveActivity.from<PairingActivityState>(id, pairingActivityName)
  if (previous) await endActivity(previous)
  else Storage.remove(activityKey)
}

export async function showPinNotice(pin: string, expiresAt: number, signal: AbortSignal) {
  try {
    await closePrevious()
    if (createPairingActivity && await LiveActivity.areActivitiesEnabled() && !signal.aborted) {
      const activity = createPairingActivity()
      const title = tx("回环 · 配对中", "Loopback · Pairing")
      if (await activity.start({title, pin}, {staleDate: expiresAt, relevanceScore: 100})) {
        try {
          if (activity.activityId) Storage.set(activityKey, activity.activityId)
        } catch { debugLog("pin", "Could not save activity ID") }
        debugLog("pin", "Live Activity started")
        return async () => {
          if (!await endActivity(activity)) await closePrevious().catch(() => undefined)
        }
      }
    }
  } catch { debugLog("pin", "Live Activity unavailable") }

  // Preserve the previous notification fallback when activities are disabled.
  if (!signal.aborted) {
    try {
      await Notification.schedule({
        title: tx("配对 PIN · ", "Pairing PIN · ") + pin,
        body: pinHint(), interruptionLevel: "timeSensitive", threadIdentifier: "loopback-pin",
      })
    } catch { debugLog("pin", "PIN notification unavailable") }
  }
  return async () => {
    try {
      await Notification.removeAllPendingsOfCurrentScript()
      await Notification.removeAllDeliveredsOfCurrentScript()
    } catch { debugLog("pin", "PIN notification cleanup failed") }
  }
}
