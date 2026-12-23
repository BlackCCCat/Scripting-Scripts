import { AbortController } from "scripting"
import { percent } from "../macos/System"
import type { Adjustment, Sound, Source } from "../shared/types"
import { browserFor, helperOwner } from "./BrowserMedia"

type Process = AppVolume.Process

type Channel = Sound & {
  source: Source
  opening: AbortController
  session?: AppVolume.Session
  work?: Promise<void>
  closing?: Promise<void>
}

const key = (p: Process) => p.objectID + ":" + p.pid
const permission = "在 Scripting → 设置 → 脚本权限 → AudioVolume 中允许「应用音量」，再点刷新。"

function message(error: unknown): string {
  const e = error as Partial<AppVolume.AppVolumeError>
  switch (e?.code) {
    case "SCRIPT_API_ACCESS_DENIED": return permission
    case "ERR_PRO_REQUIRED": return "此功能需要 Scripting Pro。"
    case "systemAudioDenied": return "请前往系统设置 → 隐私与安全性 → 屏幕与系统音频录制，允许 Scripting 访问系统音频。"
    case "targetBusy": return "音源已被占用。请先在其他窗口或菜单栏恢复原声。"
    case "noAudio": return "未检测到声音。请开始播放有声内容后重试。"
    case "targetUnavailable": return "音源已变化，请在播放时重试。"
    case "unsupportedRoute": return "请让应用通过受支持的系统默认输出设备播放。"
    case "outputChanged": return "输出设备已切换，请重新调节。"
    case "cleanupFailed": return "音频会话未能正常释放，请检查输出设备。"
    default: return [e?.message || String(error), e?.osStatus].filter(v => v != null).join(" · ")
  }
}

// A session owns its original snapshot. Keep its row even during a pause.
// Additional processes must not silently inherit an existing session's gain.
export function sources(processes: readonly Process[], controlled: Source[]): Source[] {
  const owned = controlled.length ? new Set(controlled.flatMap(s => s.processes.map(key))) : undefined
  const live = new Set<string>()
  const groups = new Map<string, Source>()
  for (const p of processes) {
    if (!p.isRunningOutput) continue
    const id = key(p)
    if (live.has(id)) continue
    live.add(id)
    if (owned?.has(id)) continue
    const browser = browserFor(p.bundleIdentifier, p.name ?? "")
    const ownerBundle = browser ? undefined : helperOwner(p)
    const name = browser ?? (ownerBundle === "com.endel.endel" ? "Endel" : p.name || p.bundleIdentifier || "进程 " + p.pid)
    const group = p.bundleIdentifier && p.name ? p.bundleIdentifier + "/" + p.name : id
    const existing = groups.get(group)
    if (existing) existing.processes.push(p)
    else groups.set(group, { id, name, browser, ownerBundle, processes: [p] })
  }
  // Retained session targets can outlive their output. Match the live
  // snapshot without replacing the original objects used for gain.
  const retained = controlled.map(s => s.processes.some(p => live.has(key(p))) ? s : {...s, inactive: true})
  return [...retained, ...groups.values()].sort((a, b) =>
    a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

export class Mixer {
  private processes: readonly Process[] = []
  private snapshot?: Source[]
  private readonly channels = new Map<string, Channel>()
  private readonly listeners = new Set<() => void>()
  private unsubscribe?: () => void
  private generation = 0
  private readID = 0
  private stopped = false
  loading = true
  issue = ""
  notice = ""
  needsCapture = false

  get rows() {
    return this.snapshot ??= sources(this.processes, Array.from(this.channels.values(), c => c.source))
  }

  get count() { return this.channels.size }
  channel(id: string) { return this.channels.get(id) }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit() {
    for (const listener of this.listeners) listener()
  }

  clearNotice(notify = true) {
    this.needsCapture = false
    this.notice = ""
    if (notify) this.emit()
  }

  // Only the visible surface observes the process list. The entry owns the sessions.
  hide() {
    this.generation++
    this.readID++
    this.unsubscribe?.()
    this.unsubscribe = undefined
    this.processes = []
    this.snapshot = undefined
    this.loading = true
  }

  async show() {
    if (this.stopped) return
    if (this.unsubscribe) return this.refresh()
    const generation = ++this.generation
    this.loading = true
    this.issue = ""
    this.emit()
    try {
      if (typeof AppVolume === "undefined") throw Error("请使用支持 AppVolume 的 Scripting for Mac 官网版。")
      const cap = await AppVolume.getCapabilities()
      if (generation !== this.generation) return
      if (!cap.isSupported) throw Error(cap.unavailableReason === "unsupportedOS"
        ? "需要 macOS 14.2 或更高版本。" : "请在 Mac 主应用或菜单栏中运行。")
      if (cap.scriptAccess !== "allowed") throw Error(permission)
      const off = await AppVolume.onProcessesChanged(() => {
        if (generation === this.generation) void this.refresh()
      })
      if (generation !== this.generation) return off()
      this.unsubscribe = off
      await this.refresh()
    } catch (error) {
      if (generation !== this.generation) return
      this.loading = false
      this.issue = message(error)
      this.emit()
    }
  }

  private async refresh() {
    const request = ++this.readID
    try {
      const processes = await AppVolume.getProcesses()
      if (request !== this.readID) return
      this.snapshot = undefined
      this.processes = processes
      this.issue = ""
    } catch (error) {
      if (request !== this.readID) return
      this.issue = message(error)
      this.hide()
    }
    this.loading = false
    this.emit()
  }

  change(source: Source, values: Adjustment) {
    if (this.stopped || (values.level != null && !Number.isFinite(values.level))) return
    let channel = this.channels.get(source.id)
    if (channel?.closing || (channel && (values.level == null || channel.level === values.level) &&
      (values.muted == null || channel.muted === values.muted))) return
    if (!channel) {
      const latest = this.rows.find(row => row.id === source.id)
      if (!latest || (values.level === 100 && !values.muted)) return
      channel = { source: latest, level: 100, muted: false, opening: new AbortController() }
      this.snapshot = undefined
      this.channels.set(source.id, channel)
    }
    if (values.level != null) channel.level = percent(values.level)
    if (values.muted != null) channel.muted = values.muted
    this.clearNotice(false)
    if (!channel.work) this.flush(channel)
    this.emit()
  }

  // At most one create/write per channel. Changes during an await overwrite
  // the desired state, never the pending session or its target objects.
  private flush(c: Channel) {
    c.work = this.apply(c).catch(async error => {
      if (c.closing || this.channels.get(c.source.id) !== c) return
      this.needsCapture = error?.code === "systemAudioDenied"
      this.notice = c.source.name + " · " + message(error)
      c.closing = this.release(c)
      await c.closing
    }).finally(() => {
      c.work = undefined
      if (!c.closing && c.session?.state === "active" &&
          (Math.round(c.session.gain * 100) !== c.level || c.session.muted !== c.muted)) this.flush(c)
      this.emit()
    })
  }

  private async apply(c: Channel) {
    if (!c.session) {
      const session = await AppVolume.createSession({
        processes: c.source.processes, gain: c.level / 100, muted: c.muted, signal: c.opening.signal,
      })
      c.session = session
      void session.closed.then(end => {
        if (c.closing || this.channels.get(c.source.id) !== c) return
        this.snapshot = undefined
        this.channels.delete(c.source.id)
        if ("error" in end && end.reason !== "targetExited")
          this.notice = c.source.name + " · " + message(end.error)
        if (this.unsubscribe) void this.refresh()
        this.emit()
      })
    }
    const s = c.session
    while (!c.closing && s.state === "active") {
      const lastGain = s.gain
      const lastMuted = s.muted
      if (c.muted && !s.muted) await s.setMuted(true)
      else if (Math.round(s.gain * 100) !== c.level) await s.setGain(c.level / 100)
      else if (!c.muted && s.muted) await s.setMuted(false)
      else break
      if (s.state === "active" && s.gain === lastGain && s.muted === lastMuted)
        throw Error("音量未生效，请恢复后重试。")
    }
  }

  private async release(c: Channel) {
    try {
      if (c.session) {
        await c.session.dispose()
        const end = await c.session.closed
        if (end.reason === "cleanupFailed") throw end.error
      }
    } catch (error) {
      this.notice = c.source.name + " · " + message(error)
    } finally {
      this.snapshot = undefined
      this.channels.delete(c.source.id)
      this.emit()
    }
  }

  async restore(id?: string) {
    this.clearNotice(false)
    const selected = Array.from(this.channels.values()).filter(c => !id || c.source.id === id)
    await Promise.all(selected.map(c => {
      if (c.closing) return c.closing
      c.closing = Promise.resolve(c.work).then(() => this.release(c))
      if (!c.session) c.opening.abort()
      this.emit()
      return c.closing
    }))
    if (this.unsubscribe) await this.refresh()
    this.emit()
  }

  async shutdown() {
    this.stopped = true
    this.hide()
    this.listeners.clear()
    await this.restore()
  }
}

// The entry point owns this instance and releases it when its host session ends.
export const mixer = new Mixer()
