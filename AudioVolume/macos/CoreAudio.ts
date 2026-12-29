import { getClass, createObjectScope, type NSObject } from "AppKit"
import {
  asCF,
  borrowed,
  cfOut,
  dataOut,
  defineFunction,
  defineHandle,
  defineStruct,
  handleOut,
  objc,
  objcIn,
  owned,
  pointer,
} from "FFI"

export function four(code: string) {
  if (code.length !== 4) throw Error("无效 Core Audio 选择器")
  return [...code].reduce((n, c) => n * 256 + c.charCodeAt(0), 0)
}

export function fourString(value: number) {
  return [24, 16, 8, 0].map((bit) => String.fromCharCode((value >>> bit) & 255)).join("")
}

export function check(status: number, label: string) {
  if (!status) return
  const tag = fourString(status)
  throw Error(label + " · OSStatus " + status + (/^[ -~]{4}$/.test(tag) ? " (" + tag + ")" : ""))
}

// Bind only after the host has granted both runtime permissions.
function bindHAL() {
  const api = { framework: "CoreAudio", returns: "int32_t" } as const
  const u = "uint32_t",
    u32 = pointer(u)
  const address = pointer(defineStruct({ selector: u, scope: u, element: u }))
  const header = [u, address, u, pointer("uint8_t")] as const
  const size = defineFunction("AudioObjectGetPropertyDataSize", { ...api, parameters: [...header, u32] })
  const read = defineFunction("AudioObjectGetPropertyData", { ...api, parameters: [...header, u32, dataOut] })
  const hz = pointer("double")
  const format = defineStruct({
    sampleRate: "double",
    formatID: u,
    flags: u,
    bytesPerPacket: u,
    framesPerPacket: u,
    bytesPerFrame: u,
    channels: u,
    bitsPerChannel: u,
    reserved: u,
  })
  const asbd = pointer(format)
  const ref = cfOut(owned("CFStringRef"))
  const managed = (release: string) =>
    handleOut(defineHandle({ type: u, framework: api.framework, release, releaseReturns: "int" }))
  const tapOut = managed("AudioHardwareDestroyProcessTap")
  const deviceOut = managed("AudioHardwareDestroyAggregateDevice")
  const makeTap = defineFunction("AudioHardwareCreateProcessTap", {
    ...api,
    parameters: [objc("CATapDescription"), tapOut],
  })
  const makeDevice = defineFunction("AudioHardwareCreateAggregateDevice", {
    ...api,
    parameters: [borrowed("CFDictionaryRef"), deviceOut],
  })
  const update = defineFunction("AudioObjectSetPropertyData", {
    ...api,
    parameters: [...header, u, objcIn("CATapDescription")],
  })

  function property<T>(
    code: string,
    scope: string,
    fn: (a: ReturnType<typeof address.allocate>, n: ReturnType<typeof u32.allocate>) => T,
  ) {
    const a = address.allocate(),
      n = u32.allocate()
    try {
      a.write(0, { selector: four(code), scope: four(scope), element: 0 })
      return fn(a, n)
    } finally {
      a.dispose()
      n.dispose()
    }
  }
  function ids(id: number, code: string, scope = "glob") {
    return property(code, scope, (a, n) => {
      check(size(id, a, 0, null, n), code + " size")
      const len = n.read()
      if (!len) return []
      if (len % 4 || len > 65536) throw Error("异常音频列表长度")
      const list = u32.allocate(len / 4)
      try {
        check(read(id, a, 0, null, n, list), code)
        return Array.from({ length: n.read() / 4 }, (_, i) => list.read(i))
      } finally {
        list.dispose()
      }
    })
  }
  function number(id: number, code: string, scope = "glob") {
    return property(code, scope, (a, n) => {
      const value = u32.allocate()
      try {
        n.write(0, 4)
        check(read(id, a, 0, null, n, value), code)
        return value.read()
      } finally {
        value.dispose()
      }
    })
  }
  function string(id: number, code: string) {
    return property(code, "glob", (a, n) => {
      const slot = ref.allocate()
      n.write(0, 8)
      const status = read(id, a, 0, null, n, slot)
      const value = slot.value
      try {
        check(status, code)
        return value?.toJS() ?? ""
      } finally {
        value?.dispose()
      }
    })
  }
  function rate(id: number) {
    return property("nsrt", "glob", (a, n) => {
      const value = hz.allocate()
      try {
        n.write(0, 8)
        check(read(id, a, 0, null, n, value), "采样率")
        return value.read()
      } finally {
        value.dispose()
      }
    })
  }
  function stereo(id: number, scope: string, sampleRate: number) {
    const streams = ids(id, "stm#", scope)
    if (streams.length !== 1 || !(sampleRate > 0)) return false
    return property("sfmt", "glob", (a, n) => {
      const value = asbd.allocate()
      try {
        n.write(0, format.size)
        check(read(streams[0], a, 0, null, n, value), "音频格式")
        const info = value.read()
        return info.channels === 2 && info.sampleRate === sampleRate
      } finally {
        value.dispose()
      }
    })
  }
  function tap(description: NSObject) {
    const slot = tapOut.allocate()
    check(makeTap(description, slot), "创建进程 Tap")
    if (!slot.value) throw Error("没有返回 Tap")
    return slot.value
  }
  function aggregate(uid: string, tapUID: string, outputUID?: string) {
    const dict = new (getClass("NSMutableDictionary"))()
    const config = {
      name: "AudioVolume",
      uid,
      private: true,
      ...(outputUID ? { master: outputUID, subdevices: [{ uid: outputUID }] } : {}),
      taps: [{ uid: tapUID, drift: true }],
    }
    for (const [key, value] of Object.entries(config)) dict.send("setObject:forKey:", value, key)
    const cf = asCF(dict, "CFDictionaryRef")
    const slot = deviceOut.allocate()
    try {
      check(makeDevice(cf, slot), "创建私有聚合设备")
    } finally {
      cf.dispose()
    }
    if (!slot.value) throw Error("没有返回聚合设备")
    return slot.value
  }
  function setDescription(id: number, description: NSObject) {
    property("tdsc", "glob", (a) => check(update(id, a, 0, null, 8, description), "更新 Tap"))
  }
  const start = defineFunction("AudioDeviceStart", { ...api, parameters: [u, pointer("uint8_t")] })
  const stop = defineFunction("AudioDeviceStop", { ...api, parameters: [u, pointer("uint8_t")] })
  function hold(desc: NSObject) {
    const t = tap(desc)
    try {
      const uid = string(t.idValue, "tuid")
      if (!uid) throw Error("无法获取保护 Tap UID")
      const ag = aggregate("AudioVolume.Hold." + uid, uid)
      try {
        check(start(ag.idValue, null), "启动静音保护")
        return {
          dispose() {
            try {
              check(stop(ag.idValue, null), "停止静音保护")
            } finally {
              try {
                ag.dispose()
              } finally {
                t.dispose()
              }
            }
          },
        }
      } catch (e) {
        ag.dispose()
        throw e
      }
    } catch (e) {
      t.dispose()
      throw e
    }
  }
  return { hold, ids, number, rate, stereo, string, tap, aggregate, setDescription, read, address }
}

let api: ReturnType<typeof bindHAL> | undefined
export function core() {
  return (api ??= bindHAL())
}
export type Target = { id: number; pid: number }
export function ownPID() {
  const scope = createObjectScope()
  try {
    return scope.run(() =>
      getClass("NSProcessInfo").send<NSObject>("processInfo").send<number>("processIdentifier"),
    )
  } finally {
    scope.dispose()
  }
}

export function active(): Target[] {
  const hal = core(),
    own = ownPID(),
    items: Target[] = []
  for (const id of hal.ids(1, "prs#"))
    try {
      if (!hal.number(id, "piro")) continue
      const pid = hal.number(id, "ppid")
      if (pid > 1 && pid !== own && pid < 0x7fffffff) items.push({ id, pid })
    } catch {
      /* Process disappeared during enumeration. */
    }
  return items
}
