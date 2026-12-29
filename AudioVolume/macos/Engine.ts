import { createObjectScope, getClass, objectOut, type NSObject } from "AppKit"
import { audioUnit, defineFunction, pointer } from "FFI"
import { check, core, four, ownPID, type Target } from "./CoreAudio"
import { privateBuffer } from "./Device"
import { endpoint, matchesRoute, recoveryOutput } from "./Eligibility"

type Resource = { idValue: number; dispose(): void }
type Meter = () => number
function bindMeters() {
  const api = { framework: "AudioToolbox", returns: "int32_t" } as const
  const u = "uint32_t",
    u32 = pointer(u),
    f32 = pointer("float")
  const set = defineFunction("AudioUnitSetProperty", { ...api, parameters: [audioUnit, u, u, u, u32, u] })
  const get = defineFunction("AudioUnitGetParameter", { ...api, parameters: [audioUnit, u, u, u, f32] })
  return function meter(mixer: NSObject): Meter {
    const unit = mixer.send<NSObject>("AUAudioUnit")
    const flag = u32.allocate()
    try {
      flag.write(0, 1)
      check(set(unit, 3007, 1, 0, flag, 4), "启用电平计")
    } finally {
      flag.dispose()
    }
    return () => {
      const f = f32.allocate()
      try {
        check(get(unit, 1000, 1, 0, f), "左声道")
        const left = f.read()
        check(get(unit, 1001, 1, 0, f), "右声道")
        return Math.max(left, f.read())
      } finally {
        f.dispose()
      }
    }
  }
}
let meters: ReturnType<typeof bindMeters> | undefined

function setDevice(node: NSObject, device: number) {
  const unit = node.send<NSObject>("AUAudioUnit")
  const error = objectOut("NSError")
  if (unit.send<number>("deviceID") !== device && !unit.send<boolean>("setDeviceID:error:", device, error))
    throw Error("绑定设备失败 " + error.read()?.send("localizedDescription"))
  if (unit.send<number>("deviceID") !== device) throw Error("设备未切换")
  return unit
}

export class Route {
  private static retiring = new Map<Route, number>()
  static flush() {
    for (const [route, timer] of Route.retiring) {
      clearTimeout(timer)
      route.finishRetirement()
    }
  }
  private finishRetirement() {
    if (!Route.retiring.delete(this)) return
    try {
      this.destroy()
    } catch (error) {
      console.error("释放旧设备失败", String(error))
    }
  }

  private scope = createObjectScope()
  private tap?: Resource
  private aggregate?: Resource
  private engine?: NSObject
  private mixer?: NSObject
  private master?: NSObject
  private description?: NSObject
  private before?: Meter
  private after?: Meter
  private disposed = false
  private routed = false
  private owner = ownPID()
  private selected = 0
  private output = 0
  private hz = 0
  private inputUnit?: NSObject
  private outputUnit?: NSObject
  private restoreBuffer = 0
  private lastSample?: number
  private advanced = 0

  constructor(readonly targets: Target[]) {}

  valid() {
    return (
      !this.disposed &&
      matchesRoute(core(), this.targets, this.owner, this.output, this.hz, this.routed, this.selected)
    )
  }

  recoveryOutput() {
    return recoveryOutput(core(), this.targets, this.owner)
  }

  prepare() {
    if (this.tap || this.disposed) throw Error("重复创建")
    this.scope.run(() => {
      const h = core()
      this.selected = h.number(1, "dOut")
      this.output = endpoint(h, this.selected)
      if (!this.output) throw Error("请选择单一输出设备")
      this.hz = h.rate(this.output)
      if (!this.valid()) throw Error("请选择正在发声的其他进程")
      const uid = h.string(this.output, "uid ")
      if (!uid || !h.stereo(this.output, "outp", this.hz) || h.ids(this.output, "stm#", "inpt").length)
        throw Error("暂仅支持无输入通道的双声道默认输出设备")
      // A generic mixdown can run at 48 kHz even when the hardware is at 44.1 kHz.
      // There is exactly one verified stereo output stream, at index zero.
      const desc = getClass("CATapDescription")
        .alloc()
        .initWithProcesses_andDeviceUID_withStream(
          this.targets.map((p) => p.id),
          uid,
          0,
        )
      this.description = desc
      if (desc.send("isExclusive")) throw Error("意外的 Tap 排除模式")
      desc.send("setPrivate:", true)
      if (parseInt(Device.systemVersion, 10) >= 26) desc.send("setProcessRestoreEnabled:", false)
      desc.send("setMuteBehavior:", 0) // Keep direct playback during the meter check.
      this.tap = h.tap(desc)
      const tapUID = h.string(this.tap.idValue, "tuid")
      if (!tapUID) throw Error("无法获取 Tap UID")
      const owners = this.targets.map(t => t.id + ":" + t.pid).join("/")
      this.aggregate = h.aggregate("AudioVolume.Native." + tapUID + "/" + owners + "/", tapUID, uid)
    })
  }

  start() {
    const device = this.aggregate?.idValue
    if (!device || this.engine || !this.valid()) throw Error("聚合音源不可用")
    this.scope.run(() => {
      const h = core()
      if (
        !h.stereo(device, "inpt", this.hz) ||
        !h.stereo(device, "outp", this.hz) ||
        h.rate(device) !== this.hz
      )
        throw Error("输入或输出流数量不匹配")
      if (h.number(this.output, "tran") === four("bltn")) {
        const original = h.number(device, "fsiz")
        if (original > 128 && privateBuffer(device, 128)) this.restoreBuffer = original
      }
      this.build(device)
    })
  }

  private build(device: number) {
    const engine = new (getClass("AVAudioEngine"))()
    this.engine = engine
    const input = engine.send<NSObject>("inputNode")
    const output = engine.send<NSObject>("outputNode")
    const fmt = getClass("AVAudioFormat").alloc().initStandardFormatWithSampleRate_channels(this.hz, 2)
    const mixer = new (getClass("AVAudioMixerNode"))()
    this.mixer = mixer
    const master = engine.send<NSObject>("mainMixerNode")
    this.master = master
    master.send("setOutputVolume:", 0)
    engine.send("attachNode:", mixer)
    // The initial input connection negotiates the hardware rate. Opening an AirPods
    // input may transiently select 24 kHz. Do not start I/O until both units are private.
    const hw = input.send<NSObject>("inputFormatForBus:", 0).send<number>("sampleRate")
    const initial =
      hw && hw !== this.hz
        ? getClass("AVAudioFormat").alloc().initStandardFormatWithSampleRate_channels(hw, 2)
        : fmt
    engine.send("connect:to:format:", input, mixer, initial)
    this.inputUnit = setDevice(input, device)
    this.outputUnit = output.send<NSObject>("AUAudioUnit")
    this.checkDevice()
    if (!this.inputUnit.send("isInputEnabled")) this.inputUnit.send("setInputEnabled:", true)
    engine.send("connect:to:format:", mixer, master, fmt)
    engine.send("prepare")
    this.checkDevice()
    const error = objectOut("NSError")
    if (!engine.send<boolean>("startAndReturnError:", error))
      throw Error("启动引擎失败 " + error.read()?.send("localizedDescription"))
    this.checkDevice()
    const meter = (meters ??= bindMeters())
    this.before = meter(mixer)
    this.after = meter(master)
  }

  private checkDevice() {
    const id = this.aggregate?.idValue
    if (!id || this.inputUnit?.send("deviceID") !== id || this.outputUnit?.send("deviceID") !== id)
      throw Error("引擎未绑定到专用音频设备")
  }

  // Keep a tap-only aggregate running across output changes. A bare CATapMuted
  // did not suppress direct sound once the last engine stopped on this Mac.
  protect() {
    if (!this.routed || !this.valid()) throw Error("音源已变化")
    return this.scope.run(() => {
      const guard = getClass("CATapDescription")
        .alloc()
        .initStereoMixdownOfProcesses(this.targets.map((t) => t.id))
      if (guard.send("isExclusive")) throw Error("意外的 Tap 排除模式")
      guard.send("setPrivate:", true)
      if (parseInt(Device.systemVersion, 10) >= 26) guard.send("setProcessRestoreEnabled:", false)
      guard.send("setMuteBehavior:", 1)
      return core().hold(guard)
    })
  }

  sample() {
    return this.scope.run(() => this.readMeters())
  }

  private readMeters() {
    this.checkRender()
    return { input: this.before!(), output: this.after!() }
  }

  checkHealth() {
    this.scope.run(() => this.checkRender())
  }

  private checkRender() {
    if (this.disposed || !this.before || !this.after || !this.engine) throw Error("音频引擎未运行")
    this.checkDevice()
    if (!this.engine.send<boolean>("isRunning")) {
      if (!this.valid() || !this.aggregate || core().rate(this.aggregate.idValue) !== this.hz)
        throw Error("音频设备已切换")
      const err = objectOut("NSError")
      if (!this.engine.send("startAndReturnError:", err)) throw Error("无法重新启动音频引擎")
      this.checkDevice()
      this.lastSample = undefined
    }
    const sample = this.master?.send<number | null>("valueForKeyPath:", "lastRenderTime.sampleTime")
    if (sample != null && sample !== this.lastSample) {
      this.lastSample = sample
      this.advanced = Date.now()
    } else if (this.advanced && Date.now() - this.advanced > 1500) throw Error("音频渲染已停止")
  }

  gain(value: number) {
    this.scope.run(() => this.adjust(value))
  }

  private adjust(value: number) {
    if (
      !Number.isFinite(value) ||
      value < 0 ||
      value > 1 ||
      !this.valid() ||
      !this.mixer ||
      !this.master ||
      !this.tap ||
      !this.description
    )
      throw Error("调音目标已变化")
    this.mixer.send("setOutputVolume:", value)
    if (!this.routed) {
      if (!(this.readMeters().input > -100) || !this.advanced)
        throw Error("尚未检测到有效输入，请检查系统音频权限")
      this.description.send("setMuteBehavior:", 2) // CATapMutedWhenTapped
      core().setDescription(this.tap.idValue, this.description)
      this.master.send("setOutputVolume:", 1)
      this.routed = true
    }
  }

  dispose(changing = false) {
    if (this.disposed) return
    this.disposed = true
    try {
      this.scope.run(() => {
        try {
          this.master?.send("setOutputVolume:", 0)
        } finally {
          this.engine?.send("stop")
        }
      })
    } finally {
      // Do not invalidate the device while AVAudioIOUnit is processing a property notification.
      if (changing && this.engine)
        Route.retiring.set(
          this,
          setTimeout(() => this.finishRetirement(), 250),
        )
      else this.destroy()
    }
  }

  private destroy() {
    try {
      this.scope.dispose()
    } finally {
      try {
        if (this.aggregate && this.restoreBuffer) privateBuffer(this.aggregate.idValue, this.restoreBuffer)
      } finally {
        try {
          this.aggregate?.dispose()
        } finally {
          this.tap?.dispose()
        }
      }
    }
  }
}
