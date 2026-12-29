import { createObjectScope, getClass, type NSObject } from "AppKit"
import { invalidateBatteries } from "../macos/Battery"
import { audioEvents } from "../macos/AudioEvents"
import { builtInDevice, currentDevice, listDevices, matchesDevice, selectDevice, type AudioDevice, type Side } from "../macos/Device"
import { access } from "../macos/System"

type Target = Pick<AudioDevice, "uid" | "name">
const changed = "AudioVolume.deviceLocks.changed"
const defaultsKey = "AudioVolume.builtInDefaults.v1"
const repairDelays = [130, 550, 1500]
const listeners = new Set<() => void>()
let stop: (() => void) | undefined
let center: NSObject | undefined
function publish() { for (const fn of listeners) fn() }

// The fallback is temporary. Only an explicit choice in AudioVolume can
// replace a saved UID, even when HAL assigns another ID on reconnection.
export function restoreDevice(side: Side, target: Target, devices: AudioDevice[], current: number) {
  const match = devices.find(d => d.uid === target.uid) ?? builtInDevice(devices, side)
  if (match && match.id !== current) return selectDevice(match, side)
}

function controller(side: Side, key: string) {
  let lastWrite = 0
  let burst = 0
  function saved(): Target | null {
    try {
      const t = Storage.get<Target>(key)
      if (t && typeof t.uid === "string" && t.uid && typeof t.name === "string") return t
    } catch {}
    return null
  }
  function save(target: Target | null) {
    try {
      if (!Storage.set(key, target ? {uid: target.uid, name: target.name} : false)) return false
    } catch { return false }
    burst = 0
    publish()
    try { center?.send("postNotificationName:object:", changed, null) } catch {}
    return true
  }
  return {
    get lock() { return saved() },
    lockCurrent(device?: AudioDevice) {
      if (!device) return save(null)
      if (!stop || device.id !== currentDevice(side) ||
          !listDevices(side).some(d => d.id === device.id && d.uid === device.uid)) return false
      return save(device)
    },
    choose(device: AudioDevice) {
      if (!selectDevice(device, side)) return false
      return !saved() || save(device)
    },
    initialize() {
      if (saved()) return
      const device = builtInDevice(listDevices(side), side)
      if (device && currentDevice(side) !== device.id) selectDevice(device, side)
    },
    reconcile() {
      const target = saved()
      if (!target) return false
      const current = currentDevice(side)
      if (matchesDevice(current, target.uid)) return false
      // Bound retries if a second utility is enforcing a conflicting route.
      const now = Date.now()
      if (now - lastWrite > 3000) burst = 0
      if (burst >= 3) return false
      if (restoreDevice(side, target, listDevices(side), current) != null) {
        lastWrite = now
        burst++
      }
      return true
    },
  }
}

const input = controller("inpt", "AudioVolume.input.v1")
const output = controller("outp", "AudioVolume.output.v1")

export const deviceLocks = {
  input, output,
  get ready() { return !!stop },
  subscribe(fn: () => void) {
    listeners.add(fn)
    return () => { listeners.delete(fn) }
  },
  start() {
    if (stop || !access.ready) return
    let pending: number | undefined
    let events: ReturnType<typeof audioEvents> | undefined
    const removers: (() => void)[] = []
    let due = 0
    function schedule(attempt = 0, delay = repairDelays[attempt]) {
      // A default-device change is actionable before the full topology settles.
      // Merge duplicate notifications without delaying a faster pending repair.
      const deadline = Date.now() + delay
      if (pending != null) {
        if (due <= deadline) return
        clearTimeout(pending)
      }
      due = deadline
      pending = setTimeout(() => {
        pending = undefined
        const retryOutput = output.reconcile()
        const retryInput = input.reconcile()
        // A device can be announced before its streams are ready.
        if (attempt + 1 < repairDelays.length && (retryInput || retryOutput)) schedule(attempt + 1)
        publish()
      }, delay)
    }
    function close() {
      for (const remove of removers.reverse()) remove()
      events?.dispose()
      if (pending != null) clearTimeout(pending)
      stop = center = undefined
    }
    try {
      events = audioEvents()
      for (const code of ["dIn ", "dOut", "dev#"]) {
        const remove = events.watch(1, code, () => {
          if (code === "dev#") invalidateBatteries()
          schedule(0, code === "dev#" ? repairDelays[0] : 25)
        })
        if (!remove) return close()
        removers.push(remove)
      }
      stop = close
    } catch { return close() }
    // Apply once, never on every panel open, reconnect or script reload.
    try {
      if (!Storage.get(defaultsKey) && Storage.set(defaultsKey, true)) {
        output.initialize()
        input.initialize()
      }
    } catch { /* Unavailable storage must not override a manual selection. */ }
    if (input.lock || output.lock) schedule()
    const scope = createObjectScope()
    removers.push(() => scope.dispose())
    try {
      scope.run(() => {
        center = getClass("NSNotificationCenter").send<NSObject>("defaultCenter")
        const token = center.send<NSObject>("addObserverForName:object:queue:usingBlock:", changed, null, null, () => schedule())
        removers.push(() => { try { center?.send("removeObserver:", token) } catch {} })
      })
    } catch { /* HAL events still read the latest stored selection. */ }
  },
  stop() { stop?.() },
}
