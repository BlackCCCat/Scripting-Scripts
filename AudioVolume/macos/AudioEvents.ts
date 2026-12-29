import { block, defineFunction, dispatchQueue, mainQueue } from "FFI"
import { core, four } from "./CoreAudio"

// Use HAL's main dispatch queue for the pointer-bearing Block. Never call JS
// on an audio thread or keep the callback's borrowed address array.
export function audioEvents() {
  const {address} = core()
  const listener = block({returns: "void", parameters: ["uint32_t", address]})
  const signature = {framework: "CoreAudio", returns: "int32_t",
    parameters: ["uint32_t", address, dispatchQueue, listener]} as const
  const add = defineFunction("AudioObjectAddPropertyListenerBlock", signature)
  const remove = defineFunction("AudioObjectRemovePropertyListenerBlock", signature)
  const queue = mainQueue()
  function watch(id: number, code: string, changed: () => void, scope = "glob") {
    const property = address.allocate()
    let registered = false
    const token = listener.bind(() => { if (registered) changed() })
    try {
      property.write(0, {selector: four(code), scope: four(scope), element: 0})
      registered = add(id, property, queue, token) === 0
      if (!registered) return
      return () => {
        if (!registered) return
        registered = false
        try { remove(id, property, queue, token) }
        catch { /* A retired HAL object no longer has a listener list. */ }
        finally { token.dispose(); property.dispose() }
      }
    } finally {
      if (!registered) { token.dispose(); property.dispose() }
    }
  }

  return {watch, dispose: () => queue.dispose()}
}

// Follow audio activity, not player windows or media metadata. Attach only
// while a saved gain needs an output stream. Coalesce bursts during launch.
export function watchStreams(refresh: () => void) {
  const events = audioEvents()
  const tracked = new Map<number, () => void>()
  let timer: number | undefined
  let closed = false
  function schedule() {
    if (closed || timer != null) return
    timer = setTimeout(() => {
      timer = undefined
      reconcile()
      refresh()
    }, 140)
  }
  function reconcile() {
    try {
      const ids = new Set(core().ids(1, "prs#"))
      for (const [id, stop] of tracked) if (!ids.has(id)) {
        stop()
        tracked.delete(id)
      }
      for (const id of ids) {
        if (tracked.has(id)) continue
        const stop = events.watch(id, "pir?", schedule)
        if (stop) tracked.set(id, stop)
      }
    } catch { /* Recover on the next list change or fallback check. */ }
  }
  let list: (() => void) | undefined
  try { list = events.watch(1, "prs#", schedule) } catch {}
  schedule()
  const fallback = setInterval(schedule, list ? 30000 : 5000)
  return () => {
    closed = true
    if (timer != null) clearTimeout(timer)
    clearInterval(fallback)
    list?.()
    for (const stop of tracked.values()) stop()
    events.dispose()
  }
}
