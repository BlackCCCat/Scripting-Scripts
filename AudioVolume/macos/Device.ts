import { defineFunction, pointer } from "FFI"
import { access as permissions, describeOutput, percent, type OutputSnapshot } from "./System"
import type { Adjustment } from "../shared/types"
import { core, check, four, fourString } from "./CoreAudio"

type Output = Adjustment & { id: number; name: string }
function bind() {
  const api = { framework: "CoreAudio", returns: "int32_t" } as const
  const u = "uint32_t",
    word = pointer(u),
    flag = pointer("uint8_t"),
    float = pointer("float")
  const { address, read } = core()
  // The bridge binds each symbol once. Reserve AudioObjectSetPropertyData for CATapDescription.
  const set = defineFunction("AudioHardwareServiceSetPropertyData", {
    framework: "AudioToolbox",
    returns: "int32_t",
    parameters: [u, address, u, flag, u, word],
  })
  const canWrite = defineFunction("AudioObjectIsPropertySettable", { ...api, parameters: [u, address, flag] })
  function access(id: number, code: "vmvc" | "volm" | "mute", value?: number) {
    const a = address.allocate(),
      ok = flag.allocate(),
      n = word.allocate()
    const mute = code === "mute"
    const v = (mute ? word : float).allocate()
    try {
      a.write(0, { selector: four(code), scope: four("outp"), element: 0 })
      if (canWrite(id, a, ok) || !ok.read()) return
      if (value != null) {
        if (!Number.isFinite(value) || value < 0 || value > 1 || core().number(1, "dOut") !== id)
          throw Error("输出设备或音量已变化")
        const encoded = mute ? value : new Uint32Array(new Float32Array([value]).buffer)[0]
        const bits = word.allocate()
        try {
          bits.write(0, encoded)
          check(set(id, a, 0, null, 4, bits), "调节系统输出")
        } finally {
          bits.dispose()
        }
      }
      n.write(0, 4)
      if (read(id, a, 0, null, n, v)) return
      return v.read()
    } finally {
      v.dispose()
      n.dispose()
      ok.dispose()
      a.dispose()
    }
  }
  function writeWord(id: number, code: "fsiz" | "dIn ", value: number) {
    const a = address.allocate(),
      bits = word.allocate(),
      ok = flag.allocate()
    try {
      a.write(0, { selector: four(code), scope: four("glob"), element: 0 })
      if (canWrite(id, a, ok) || !ok.read()) return false
      bits.write(0, value)
      return set(id, a, 0, null, 4, bits) === 0
    } finally {
      bits.dispose()
      a.dispose()
      ok.dispose()
    }
  }
  const info = (id: number, patch?: Adjustment): Output => {
    const level = patch?.level == null ? undefined : patch.level / 100
    const scalar = access(id, "vmvc", level) ?? access(id, "volm", level)
    const mute = access(id, "mute", patch?.muted == null ? undefined : Number(patch.muted))
    return {
      id,
      name: core().string(id, "lnam"),
      level: scalar == null ? undefined : Math.round(100 * scalar),
      muted: mute == null ? undefined : !!mute,
    }
  }
  return { info, writeWord }
}
let device: ReturnType<typeof bind> | undefined
export function output(id = core().number(1, "dOut"), patch?: Adjustment) {
  return (device ??= bind()).info(id, patch)
}

// Read the label, transport and gain from the same HAL object. Reject edits from
// a previous output even if a route change lands between two slider events.
export function readOutput(edit?: {id: number; patch: Adjustment}): OutputSnapshot {
  if (permissions.ready) {
    try {
      const hal = core()
      const id = hal.number(1, "dOut")
      if (!id) throw Error("没有默认输出")
      const current = output(id, edit?.id === id ? edit.patch : undefined)
      let portType = ""
      try { portType = fourString(hal.number(id, "tran")) } catch {}
      const device = describeOutput({portType, portName: current.name})
      const sound = current.level == null ? null : {
        level: percent(current.level), muted: !!current.muted, canMute: current.muted != null,
      }
      return {id, device, sound}
    } catch { /* A device can disappear during the read. Recheck on the next tick. */ }
  }
  return {id: 0, device: describeOutput(), sound: null}
}

export function privateBuffer(id: number, frames: number) {
  return (device ??= bind()).writeWord(id, "fsiz", frames)
}

// A runtime setting, scoped to this script instance. Default input is changed
// only while building engines and only when the two endpoints match.
export const bluetooth = { enabled: false }

let lease: { users: number; restore: () => void } | undefined
export function acquireInput(): (() => void) | undefined {
  if (!bluetooth.enabled) return
  const h = core()
  const bt = (id: number) => [four("blue"), four("blea")].includes(h.number(id, "tran"))
  const outputID = h.number(1, "dOut")
  if (!bt(outputID)) return
  const current = () => h.number(1, "dIn ")
  function join(active: NonNullable<typeof lease>) {
    active.users++
    return () => {
      if (--active.users === 0) {
        lease = undefined
        active.restore()
      }
    }
  }
  if (lease) return join(lease)
  const previous = current()
  if (!previous || !bt(previous) || h.string(previous, "lnam") !== h.string(outputID, "lnam")) return
  const builtIn = h
    .ids(1, "dev#")
    .find((id) => h.number(id, "tran") === four("bltn") && h.ids(id, "stm#", "inpt").length > 0)
  if (!builtIn || current() !== previous) return
  const uid = h.string(previous, "uid ")
  const select = (id: number) => (device ??= bind()).writeWord(1, "dIn ", id)
  if (!uid || !select(builtIn)) return
  lease = {
    users: 0,
    restore() {
      if (
        current() === builtIn &&
        h.ids(1, "dev#").includes(previous) &&
        h.string(previous, "uid ") === uid &&
        (!select(previous) || current() === builtIn)
      )
        throw Error("请检查系统默认输入是否已恢复")
    },
  }
  return join(lease)
}
