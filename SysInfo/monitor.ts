import { AppEvents, Script } from "scripting"
import { Sampler } from "./collectors/sampler"
import { Inventory, Point, Readings, Sample, appendPoint, measure } from "./metrics"
import {
  accessDenied,
  machineIcon,
  probe,
  processes,
  runtime,
  Runtime,
  supply,
  volumes,
} from "./collectors/host"

export const refreshIntervals = [1, 2, 5, 10] as const
type RefreshInterval = (typeof refreshIntervals)[number]
const intervalKey = "refreshIntervalSeconds"

function savedInterval(fallback: RefreshInterval = 2): RefreshInterval {
  try {
    const saved = Storage.get<number>(intervalKey)
    return refreshIntervals.find((seconds) => seconds === saved) ?? fallback
  } catch {
    return fallback
  }
}

function device() {
  return {
    model: Device.hardwareModel,
    os: Device.systemVersion,
    ram: Device.physicalMemory,
    process: Device.processMemoryUsage,
    thermal: Device.thermalState,
    low: Device.isLowPowerModeEnabled,
    screen: Device.screen,
    pixels: Device.nativeScreen,
    hz: Device.maximumFramesPerSecond,
    battery: Device.batteryLevel,
    state: Device.batteryState,
  }
}

export type State = {
  device: ReturnType<typeof device>
  runtime?: Runtime
  inventory?: Inventory
  sample?: Sample
  readings?: Readings
  history: Point[]
  brightness?: number
  icon?: UIImage
  path?: Device.NetworkState
  addresses?: ReturnType<typeof Device.networkInterfaces>
  volumes?: Awaited<ReturnType<typeof volumes>>
  supply?: Awaited<ReturnType<typeof supply>>
  processes?: Awaited<ReturnType<typeof processes>>
  errors: Record<string, string>
  seconds: RefreshInterval
  paused: boolean
  blocked: boolean
}

// One sampler per window. Details and overview subscribe to the same snapshot.
export class Monitor {
  state: State = {
    device: device(),
    history: [],
    errors: {},
    seconds: savedInterval(),
    paused: false,
    blocked: false,
  }
  private listeners = new Set<(s: State) => void>()
  private timer?: number
  private notifyTimer?: number
  private stopped = true
  private background = false
  private hidden = false
  private generation = 0
  private unsubscribeHome?: () => void
  private sampler = new Sampler()
  private running = false
  private next = new Map<string, number>()
  private pending = new Set<string>()
  private previous?: Sample
  private failures = 0
  private warmup = true

  subscribe = (listener: (s: State) => void) => {
    this.listeners.add(listener)
    listener(this.state)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private update(change: Partial<State>) {
    if (this.stopped) return
    this.state = { ...this.state, ...change }
    if (this.notifyTimer == null) {
      this.notifyTimer = setTimeout(() => {
        this.notifyTimer = undefined
        this.listeners.forEach((listener) => listener(this.state))
      }, 70)
    }
  }

  private error(key: string, error?: unknown) {
    if (error == null && !this.state.errors[key]) return
    const errors = { ...this.state.errors }
    if (error == null) delete errors[key]
    else errors[key] = accessDenied(error) ? "未获授权，请在脚本权限中允许后重试" : String(error).slice(0, 160)
    this.update({ errors })
  }

  private get inactive() {
    return this.stopped || this.hidden || this.state.paused || this.state.blocked
  }

  // Visibility is independent of the user's pause setting.
  private tabChanged = (event: Script.HomeTabEvent) => {
    if (event === "reselected") return
    this.hidden = event === "deselected"
    this.resetSampling()
    if (!this.hidden && !this.state.errors["刷新间隔"]) {
      const seconds = savedInterval(this.state.seconds)
      if (seconds !== this.state.seconds) this.update({ seconds })
    }
    if (!this.inactive) this.refreshDevice()
    this.schedule(0)
  }

  private resetSampling() {
    this.generation++
    this.sampler.close()
    this.previous = undefined
    this.warmup = true
    clearTimeout(this.timer)
  }

  private refreshDevice() {
    this.next.delete("电源")
    this.next.delete("brightness")
    Device.getNetworkState()
      .then(this.pathChanged)
      .catch((error) => this.error("网络路径", error))
  }

  private pathChanged = (path: Device.NetworkState) => {
    this.next.delete("addresses")
    if (!this.inactive) this.update({ path })
  }
  private batteryChanged = () => {
    this.next.delete("电源")
    if (!this.inactive) this.update({ device: device() })
  }
  private phase = (value: string) => {
    this.background = value === "background"
    this.schedule(this.background ? 15000 : 100)
  }

  start() {
    if (!this.stopped) return
    this.stopped = false
    this.hidden = false
    if (Script.env === "home_screen") this.unsubscribeHome = Script.onHomeTabEvent(this.tabChanged)
    AppEvents.scenePhase.addListener(this.phase)
    try {
      Device.addNetworkChangeListener(this.pathChanged)
    } catch (error) {
      this.error("网络路径", error)
    }
    Device.addBatteryLevelListener(this.batteryChanged)
    Device.addBatteryStateListener(this.batteryChanged)
    this.schedule(0)
  }

  stop() {
    if (this.stopped) return
    this.stopped = true
    this.unsubscribeHome?.()
    this.unsubscribeHome = undefined
    this.resetSampling()
    clearTimeout(this.notifyTimer)
    this.notifyTimer = undefined
    AppEvents.scenePhase.removeListener(this.phase)
    Device.removeNetworkChangeListener(this.pathChanged)
    Device.removeBatteryLevelListener(this.batteryChanged)
    Device.removeBatteryStateListener(this.batteryChanged)
    this.listeners.clear()
  }

  private saveInterval(seconds: RefreshInterval) {
    try {
      const saved = Storage.set(intervalKey, seconds)
      this.error("刷新间隔", saved ? undefined : "无法保存，当前选择仅本次有效")
    } catch (error) {
      this.error("刷新间隔", error)
    }
  }

  configure(seconds: RefreshInterval, paused: boolean) {
    if (seconds !== this.state.seconds) this.saveInterval(seconds)
    if (this.state.paused !== paused) {
      this.resetSampling()
      if (!paused && !this.hidden) this.refreshDevice()
    }
    this.update({ seconds, paused })
    this.schedule(paused ? 0 : 100)
  }

  retry() {
    const retryInterval = this.state.errors["刷新间隔"]
    this.next.clear()
    this.resetSampling()
    this.failures = 0
    this.update({ blocked: false, paused: false, errors: {} })
    if (retryInterval) this.saveInterval(this.state.seconds)
    this.schedule(0)
  }

  private schedule(delay: number) {
    clearTimeout(this.timer)
    if (this.inactive) return
    this.timer = setTimeout(() => {
      void this.tick()
    }, delay)
  }

  private due(key: string, seconds: number) {
    const now = Date.now()
    if (now < (this.next.get(key) ?? 0)) return false
    this.next.set(key, now + seconds * 1000)
    return true
  }

  private slow(key: string, seconds: number, job: () => Promise<Partial<State>>) {
    if (this.pending.has(key) || !this.due(key, seconds)) return
    this.pending.add(key)
    job()
      .then((change) => {
        this.error(key)
        if (this.inactive) this.next.delete(key)
        else this.update(change)
      })
      .catch((error) => this.error(key, error))
      .finally(() => this.pending.delete(key))
  }

  private extras(mode: Runtime) {
    if (!this.state.icon) this.slow("设备图", 300, async () => ({ icon: await machineIcon() }))
    this.slow("硬件", 300, async () => ({ inventory: await probe<Inventory>(mode, "inventory") }))
    this.slow("存储", 30, async () => ({ volumes: await volumes() }))
    this.slow("进程", 10, async () => ({ processes: await processes() }))
    this.slow("电源", 20, async () => ({ supply: await supply() }))
    if (this.due("addresses", 30)) {
      try {
        this.update({ addresses: Device.networkInterfaces() })
        this.error("接口")
      } catch (error) {
        this.error("接口", error)
      }
    }
  }

  private async tick() {
    if (this.running || this.inactive) return
    this.running = true
    const generation = this.generation
    const start = Date.now()
    try {
      const mode = this.state.runtime ?? (await runtime())
      if (generation !== this.generation || this.inactive) return
      if (!this.state.runtime) this.update({ runtime: mode })
      const screen = this.due("brightness", 10)
      const sample = await this.sampler.read(mode, screen)
      if (generation !== this.generation || this.inactive) return
      const readings = measure(sample, this.previous)
      this.previous = sample
      this.failures = 0
      this.error("采集")
      this.error("传感器", sample.errors.length ? sample.errors.join(" · ") : undefined)
      this.update({
        device: device(),
        sample,
        readings,
        history: appendPoint(this.state.history, readings.point),
        brightness: "brightness" in sample ? (sample.brightness ?? undefined) : this.state.brightness,
      })
      this.extras(mode)
    } catch (error) {
      if (generation !== this.generation || this.inactive) return
      this.previous = undefined
      this.error("采集", error)
      this.update({
        blocked: accessDenied(error) || ++this.failures >= 3,
        readings: undefined,
        sample: undefined,
      })
    } finally {
      this.running = false
      const delay = this.background
        ? 15000
        : this.failures
          ? 5000
          : this.warmup
            ? 600
            : this.state.seconds * 1000
      if (this.previous) this.warmup = false
      this.schedule(generation !== this.generation ? 0 : Math.max(250, delay - (Date.now() - start)))
    }
  }
}
