import { deviceLocks } from "./DeviceLocks"
import { acquireInput } from "../macos/Device"
import { audioEvents } from "../macos/AudioEvents"
import { core } from "../macos/CoreAudio"
import { Route } from "../macos/Engine"
import { Mixer } from "./Mixer"

export const mixer = new Mixer((targets) => new Route(targets), undefined, () => deviceLocks.input.lock ? undefined : acquireInput())
let stopMonitor: (() => void) | undefined

function monitor() {
  let events: ReturnType<typeof audioEvents> | undefined
  let output = 0
  let nextCheck = 0
  let changed: number | undefined
  let unwatch: (() => void) | undefined
  let unrate: (() => void) | undefined
  function schedule() {
    if (changed != null) return
    changed = setTimeout(() => {
      changed = undefined
      check(true)
    }, 25)
  }
  function check(force = false) {
    let id = 0
    try { id = core().number(1, "dOut") } catch {}
    const now = Date.now()
    if (id !== output) {
      output = id
      unrate?.()
      unrate = undefined
      try { if (id) unrate = events?.watch(id, "nsrt", schedule) } catch {}
    } else if (!force && now < nextCheck) return
    nextCheck = now + 1200
    mixer.verify()
  }
  try {
    events = audioEvents()
    unwatch = events.watch(1, "dOut", schedule)
  } catch { /* Retain the fast fallback if HAL rejects registration. */ }
  const timer = setInterval(() => check(!!unwatch), unwatch ? 1200 : 160)
  schedule()
  return () => {
    clearInterval(timer)
    if (changed != null) clearTimeout(changed)
    unwatch?.()
    unrate?.()
    events?.dispose()
  }
}

mixer.watch(() => {
  if (mixer.count) stopMonitor ??= monitor()
  else {
    stopMonitor?.()
    stopMonitor = undefined
  }
})

export function shutdown() {
  deviceLocks.stop()
  stopMonitor?.()
  stopMonitor = undefined
  mixer.stop()
  Route.flush()
}
