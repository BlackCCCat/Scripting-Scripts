import type { Target } from "../macos/CoreAudio"
import type { Adjustment, Source as SourceSnapshot } from "../shared/types"

export type Source = {
  key: string
  name: string
  targets: Target[]
  snapshot?: SourceSnapshot
  inactive?: boolean
  metering?: boolean
}
export type AudioRoute = {
  prepare(): void
  start(): void
  sample(): { input: number; output: number }
  gain(value: number): void
  valid(): boolean
  protect?(): { dispose(): void }
  checkHealth?(): void
  recoveryOutput?(): string | null
  dispose(changing?: boolean): void
}
type Channel = {
  source: Source
  level: number
  muted: boolean
  route: AudioRoute
  ready: boolean
  guard?: { dispose(): void }
  idleSince?: number
  waiting?: string
  retired?: boolean
  restore?: () => void
}
const wait = (ms: number) => new Promise<void>((done) => setTimeout(() => done(), ms))

export class Mixer {
  private channels = new Map<string, Channel>()
  private closed = false
  private listeners = new Set<() => void>()
  issue = ""
  constructor(
    private create: (targets: Target[]) => AudioRoute,
    private delay = wait,
    private acquire?: () => (() => void) | undefined,
  ) {}
  get count() {
    return this.channels.size
  }
  channel(key: string) {
    return this.channels.get(key)
  }
  watch(cb: () => void) {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }
  private emit() {
    for (const fn of this.listeners) fn()
  }
  private owns(c: Channel) {
    return this.channel(c.source.key) === c
  }
  get retainedSources() {
    return Array.from(this.channels.values(), (channel) => channel.source)
  }
  private overlaps(targets: Target[]) {
    if (!this.channels.size) return false
    const ids = new Set(targets.map(t => t.id))
    for (const {source} of this.channels.values()) {
      if (source.targets.some(t => ids.has(t.id))) return true
    }
    return false
  }
  private release(c: Channel) {
    if (!this.owns(c)) return
    this.channels.delete(c.source.key)
    try {
      try {
        if (!c.retired) c.route.dispose()
      } finally {
        try {
          c.guard?.dispose()
        } finally {
          this.restore(c)
        }
      }
    } catch (e) {
      this.issue = "释放音源失败 · " + String(e)
    }
  }
  reset(key?: string) {
    this.issue = ""
    for (const c of this.channels.values()) if (!key || c.source.key === key) this.release(c)
    this.emit()
  }
  stop() {
    this.closed = true
    this.listeners.clear()
    this.reset()
  }
  verify(now = Date.now()) {
    for (const c of this.channels.values()) {
      // Ignore brief slider crossings. A muted channel at 100% still needs its tap.
      if (c.idleSince != null && now - c.idleSince >= 1200) {
        this.release(c)
        this.emit()
        continue
      }
      if (c.waiting !== undefined) {
        const key = this.routeKey(c)
        if (key === null) {
          this.release(c)
          this.emit()
        } else if (key && c.waiting !== key) this.retry(c.source.key)
        continue
      }
      if (!c.ready) continue
      try {
        if (!c.route.valid()) throw Error("音源或输出设备已变化")
        if (c.route.checkHealth) c.route.checkHealth()
        else c.route.sample()
      } catch (error) {
        void this.recover(c, error)
      }
    }
  }

  private routeKey(c: Channel) {
    try {
      return c.route.recoveryOutput?.() ?? null
    } catch {
      return null
    }
  }

  retry(key: string) {
    const c = this.channel(key)
    if (!c || c.waiting === undefined) return
    c.waiting = undefined
    void this.recover(c, Error("正在等待音源"))
  }

  private async recover(c: Channel, error: unknown) {
    if (!this.owns(c) || (!c.ready && !c.retired)) return
    c.ready = false
    this.emit()
    try {
      const old = c.route
      if (!old.recoveryOutput) throw error
      if (!c.retired) this.retire(c)
      // Wait for a stable output and sample rate. Never choose a replacement by name.
      let last = "",
        attempts = 0,
        stable = 0
      for (let tick = 0; tick < 65; tick++) {
        await this.delay(90)
        if (!this.owns(c)) return
        const key = old.recoveryOutput()
        if (key == null) throw Error("原音源已退出")
        if (!key || key !== last) {
          last = key
          stable = 0
          continue
        }
        // A2DP can report the call profile briefly while a headset connects.
        if (key.endsWith(":24000") && ++stable < 9) continue
        this.replace(c)
        try {
          await this.start(c, attempts === 0)
          return
        } catch (cause) {
          if (!this.owns(c)) return
          if (++attempts >= 3) throw cause
          this.retire(c)
          last = ""
        }
      }
      throw Error("等待音源或输出设备超时")
    } catch (cause) {
      if (!this.owns(c)) return
      // Never drop a live mute just because the player paused or the device
      // was slow. Stop retrying until a new usable route or an explicit retry.
      const waiting = c.guard ? this.routeKey(c) : null
      if (waiting !== null) {
        if (!c.retired) this.retire(c)
        c.waiting = waiting
      } else {
        this.issue = c.source.name + " · " + String(cause)
        this.release(c)
      }
      this.emit()
    }
  }

  private restore(c: Channel) {
    const restore = c.restore
    c.restore = undefined
    restore?.()
  }

  private retire(c: Channel) {
    c.retired = true
    c.route.dispose(true)
  }
  private replace(c: Channel) {
    c.route = this.create(c.source.targets)
    c.retired = false
  }

  private async start(c: Channel, allowCompatibility = true) {
    c.restore = allowCompatibility ? this.acquire?.() : undefined
    const temporary = !!c.restore
    for (let pass = 0; this.owns(c); pass++) {
      try {
        try {
          if (c.restore) await this.delay(350)
          if (!this.owns(c)) return
          await this.open(c)
        } finally {
          this.restore(c)
        }
        if (temporary && !pass) await this.delay(650)
        if (!this.owns(c)) return
        if (temporary && !pass) {
          if (!c.route.valid()) throw Error("恢复输入后输出已变化")
          c.route.sample()
          c.route.gain(c.muted ? 0 : c.level / 100)
        }
        c.guard ??= c.route.protect?.()
        c.ready = true
        this.emit()
        return
      } catch (error) {
        if (!this.owns(c)) return
        const restoredInput = temporary && pass === 0
        if (pass >= (temporary ? 2 : 1) || !c.route.recoveryOutput) throw error
        if ((!restoredInput && c.route.valid()) || c.route.recoveryOutput() === null) throw error
        this.retire(c)
        await this.delay(restoredInput ? 1600 : 500)
        if (!this.owns(c)) return
        this.replace(c)
      }
    }
  }

  private async open(c: Channel) {
    c.route.prepare()
    await this.delay(65)
    if (!this.owns(c)) return
    c.route.start()
    for (let i = 0; i < 24; i++) {
      await this.delay(i < 5 ? 30 : 80)
      if (!this.owns(c)) return
      if (c.route.sample().input > -100) {
        c.route.gain(c.muted ? 0 : c.level / 100)
        return
      }
    }
    throw Error("未检测到声音，请检查系统音频权限并播放音频")
  }

  async change(source: Source, patch: Adjustment) {
    if (this.closed || (patch.level != null && !Number.isFinite(patch.level))) return
    const level = patch.level == null ? undefined : Math.max(0, Math.min(100, Math.round(patch.level)))
    let c = this.channel(source.key)
    this.issue = ""
    try {
      if (c) {
        if (level != null) c.level = level
        if (patch.muted != null) c.muted = patch.muted
        c.idleSince = !c.source.metering && c.level === 100 && !c.muted ? c.idleSince ?? Date.now() : undefined
        if (c.ready) c.route.gain(c.muted ? 0 : c.level / 100)
        this.emit()
        return
      }
      if ((level ?? 100) === 100 && !patch.muted) return
      if (source.inactive || !source.targets.length || this.overlaps(source.targets))
        throw Error("音源已被占用")
      c = {
        source,
        level: level ?? 100,
        muted: !!patch.muted,
        route: this.create(source.targets),
        ready: false,
      }
      this.channels.set(source.key, c)
      this.emit()
      await this.start(c)
    } catch (e) {
      if (c && !this.owns(c)) return
      if (c?.ready && c.route.recoveryOutput) return this.recover(c, e)
      this.issue = source.name + " · " + String(e)
      if (c) this.release(c)
      this.emit()
    }
  }
}
