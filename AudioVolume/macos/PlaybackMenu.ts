import { runningApplication } from "./Native"
import type { Candidate } from "../shared/types"
import { actionState, endelState, type PlaybackAction } from "../services/Transport"
import {
  borrowed,
  castCF,
  cfArrayElement,
  cfOut,
  cfString,
  cfType,
  defineFunction,
  owned,
  type CFReference,
  type OpaqueCF,
} from "FFI"

function bindMenu() {
  const framework = "ApplicationServices"
  const ax = cfType(
    defineFunction("AXUIElementGetTypeID", { framework, returns: "size_t", parameters: [] })(),
  )
  const trusted = defineFunction("AXIsProcessTrusted", { framework, returns: "uint8_t", parameters: [] })
  const create = defineFunction("AXUIElementCreateApplication", {
    framework,
    returns: owned(ax),
    parameters: ["int32_t"],
  })
  const api = { framework, returns: "int32_t" } as const
  const element = borrowed(ax),
    key = borrowed("CFStringRef"),
    slot = cfOut(owned("CFTypeRef"))
  const read = defineFunction("AXUIElementCopyAttributeValue", { ...api, parameters: [element, key, slot] })
  const press = defineFunction("AXUIElementPerformAction", { ...api, parameters: [element, key] })
  const timeout = defineFunction("AXUIElementSetMessagingTimeout", { ...api, parameters: [element, "float"] })
  return (target: Candidate, expected?: PlaybackAction) => {
    const { pid, bundle } = target
    const matches = () => runningApplication(bundle, true)?.pid === pid
    if (!matches()) return "idle" as const
    if (!trusted()) return "denied" as const
    const refs: { dispose(): void }[] = []
    function keep<T extends { dispose(): void }>(r: T) {
      refs.push(r)
      return r
    }
    type Item = CFReference<OpaqueCF>
    const keys = new Map<string, ReturnType<typeof cfString>>()
    function attribute(item: Item, name: string) {
      const out = slot.allocate()
      if (!keys.has(name)) keys.set(name, keep(cfString(name)))
      if (read(item, keys.get(name)!, out)) return
      const value = out.value
      return value ? keep(value) : undefined
    }
    const title = (item: Item) => String(attribute(item, "AXTitle")?.toJS() ?? "").trim()
    function children(item: Item, name = "AXChildren") {
      const v = attribute(item, name)
      if (!v) return []
      const list = keep(castCF(v, "CFArrayRef"))
      return Array.from({ length: Math.min(48, list.length) }, (_, i) => keep(cfArrayElement(list, i, ax)))
    }
    try {
      const app = create(pid)
      if (!app) return "idle" as const
      timeout(keep(app), 0.12)
      const text = (el: Item, key: string) => String(attribute(el, key)?.toJS() ?? "")
      const enabled = (el: Item) => !!attribute(el, "AXEnabled")?.toJS()
      const endel = bundle === "com.endel.endel"
      const hits: { item: Item; state: PlaybackAction }[] = []
      function add(item: Item, id = "") {
        let state: PlaybackAction | undefined
        for (const attr of id
          ? ["AXDescription", "AXHelp", "AXTitle"]
          : ["AXTitle", "AXDescription", "AXHelp"]) {
          state = actionState(text(item, attr), id) ?? state
          if (state && state !== "toggle") break
        }
        if (state && enabled(item)) hits.push({ item, state })
      }
      if (!endel) {
        const bar = attribute(app, "AXMenuBar")
        for (const top of bar ? children(keep(castCF(bar, ax))) : []) {
          if (!/^(播放|控制|播放控制|播放器|媒体|playback|controls|player|media|play)$/i.test(title(top)))
            continue
          for (const menu of children(top))
            for (const item of children(menu)) {
              if (actionState(title(item))) add(item)
            }
        }
      }
      const combined = hits.length === 1 && hits[0].state === "toggle" ? hits.pop() : undefined
      if (!hits.length) {
        const queue = children(app, "AXWindows").slice(0, endel ? 2 : 3)
        let remaining = endel ? 160 : 200
        for (let i = 0; i < queue.length; i++) {
          const buttons: { item: Item; id: string }[] = []
          for (const item of children(queue[i])) {
            if (--remaining < 0) return "idle" as const
            const role = text(item, "AXRole")
            if (
              /^AX(Group|Toolbar|SplitGroup|ScrollArea|LayoutArea|TabGroup)$/.test(role) ||
              (endel && role === "AXWebArea")
            )
              queue.push(item)
            if (role !== "AXButton") continue
            if (endel) {
              const state = endelState(attribute(item, "AXDOMClassList")?.toJS())
              if (state && enabled(item)) hits.push({ item, state })
            } else buttons.push({ item, id: text(item, "AXIdentifier") })
          }
          const transport = buttons.some((b) =>
            /^(backward|forward|previous|next)(\.end)?(\.fill)?$/i.test(b.id),
          )
          for (const { item, id } of buttons) {
            if (/^(play|pause|playpause)(\.circle)?(\.fill)?$/i.test(id) || (transport && !id)) add(item, id)
          }
        }
      }
      if (combined && (!hits.length || (hits.length === 1 && hits[0].state === "toggle"))) hits[0] = combined
      if (hits.length !== 1) return "idle" as const
      const { item, state } = hits[0]
      if (!expected) return state
      if (state !== expected || !matches() || !enabled(item)) return "changed" as const
      return press(item, keep(cfString("AXPress"))) ? ("changed" as const) : ("ok" as const)
    } finally {
      for (let i = refs.length - 1; i >= 0; i--) refs[i].dispose()
    }
  }
}

let bound: ReturnType<typeof bindMenu> | undefined
export async function accessiblePlayer(target: Candidate, expected?: PlaybackAction) {
  const read = (bound ??= bindMenu())
  const result = read(target, expected)
  if (result !== "ok" || target.bundle !== "com.endel.endel" || !expected || expected === "toggle")
    return result
  // Keep the script responsive while the background renderer updates.
  for (const ms of [80, 120, 200, 350, 550]) {
    await new Promise<void>((resolve) => setTimeout(resolve, ms))
    const next = read(target)
    if (next !== expected) return next === (expected === "playing" ? "paused" : "playing") ? "ok" : "changed"
  }
  return "unchanged"
}
