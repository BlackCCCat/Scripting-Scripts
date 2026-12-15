import { debugLog } from "../core/debug"
import { tx } from "../core/i18n"

// This result belongs to the current script run. Tunnel events and UI remounts
// must not erase it or turn an imported record into a successful local pairing.
type Result = { phase: "working" | "success" | "cancelled" | "failed"; message: string; time: string }
let result: Result | undefined
const listeners = new Set<() => void>()

export function pairingResult() { return result }

export function observePairingResult(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function setResult(next: Result | undefined) {
  result = next
  if (next) debugLog("pairing", next.phase, next.message)
  for (const listener of listeners) listener()
}

export function resetPairingResult() { setResult(undefined) }

function report(phase: Result["phase"], message: string) {
  setResult({phase, message, time: new Date().toTimeString().slice(0, 8)})
}

export async function trackPairing(signal: AbortSignal, job: (progress: (message: string) => void) => Promise<void>) {
  try {
    await job(message => report("working", message))
  } catch (error) {
    if (signal.aborted) report("cancelled", tx("已取消配对", "Pairing cancelled"))
    else report("failed", error instanceof Error ? error.message : String(error))
    return false
  }
  report("success", tx("已验证并保存配对记录，隧道连接成功。", "Pairing verified and saved. Tunnel connected."))
  return true
}
