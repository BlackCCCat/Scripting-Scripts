import { acquireInput } from "../macos/Device"
import { core } from "../macos/CoreAudio"
import { Route } from "../macos/Engine"
import { Mixer } from "./Mixer"

export const mixer = new Mixer((targets) => new Route(targets), undefined, acquireInput)
let monitor: number | undefined
let lastOutput = 0
let nextCheck = 0
function poll() {
  // Only a single HAL read per fast tick regardless of the number of channels.
  let current = 0
  try {
    current = core().number(1, "dOut")
  } catch {}
  const now = Date.now()
  if (current === lastOutput && now < nextCheck) return
  lastOutput = current
  nextCheck = now + 1200
  mixer.verify()
}
mixer.watch(() => {
  if (mixer.count && monitor == null) monitor = setInterval(poll, 160)
  if (!mixer.count && monitor != null) {
    clearInterval(monitor)
    monitor = undefined
  }
})

export function shutdown() {
  if (monitor != null) clearInterval(monitor)
  monitor = undefined
  mixer.stop()
  Route.flush()
}

