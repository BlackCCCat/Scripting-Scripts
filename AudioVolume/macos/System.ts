import type { Adjustment, Sound } from "../shared/types"

export const access = {shell: true, objc: false}

export async function run(command: string, timeout = 4) {
  if (!access.shell) throw Error("请在 Scripting 的脚本权限中允许 Shell 执行。")
  const r = await Shell.run(command, {timeout}).catch(e => {
    if (e?.code === "SCRIPT_API_ACCESS_DENIED") access.shell = false
    throw e
  })
  if (r.timedOut || r.cancelled) throw Error("操作超时，请重试。")
  if (r.exitCode !== 0) throw Error("无法执行系统命令。")
  return r.output.trim()
}

export function osascript(source: string, language: "AppleScript" | "JavaScript" = "AppleScript") {
  return "/usr/bin/osascript -l " + language + " -e '" + source.replace(/'/g, "'\\''") + "'"
}

export function percent(n: number) {
  if (!Number.isFinite(n)) throw Error("音量无效")
  return Math.round(Math.max(0, Math.min(n, 100)))
}

// Only send the property that changed. Read back the device's own rounded value.
export async function systemSound(change: Adjustment): Promise<Sound> {
  const script = []
  if (change.level != null) script.push("set volume output volume " + percent(change.level))
  if (change.muted != null) script.push("set volume " + (change.muted ? "with" : "without") + " output muted")
  script.push("set v to get volume settings", "return {output volume of v, output muted of v}")
  const result = await run("/usr/bin/osascript " + script.map(line => "-e '" + line + "'").join(" "))
  return parseSound(result)
}

export function parseSound(result: string) {
  const match = result.match(/^(\d+),\s*(true|false)$/)
  if (!match || +match[1] > 100) throw Error("此设备不支持系统音量调节。")
  return {level: +match[1], muted: match[2] === "true"}
}

// Maintain one in-flight command and merge any later slider and mute events.
export class SoundWriter {
  private pending?: Adjustment
  private running?: Promise<void>
  constructor(private apply: (patch: Adjustment) => Promise<Sound>,
              private report: (sound: Sound | null) => void) {}
  get busy() { return !!this.running }
  change(patch: Adjustment) {
    this.pending = {...this.pending, ...patch}
    if (!this.running) this.running = this.drain()
    return this.running
  }
  private async drain() {
    try {
      while (this.pending) {
        const patch = this.pending
        this.pending = undefined
        const actual = await this.apply(patch)
        if (!this.pending) this.report(actual)
      }
    } catch {
      this.pending = undefined
      this.report(null)
    } finally {
      this.running = undefined
    }
  }
}

export function describeOutput(port?: {portType: string, portName: string}) {
  const name = port?.portName || "默认输出设备"
  const type = port?.portType.trim().toLowerCase() ?? ""
  let icon = "hifispeaker.fill"
  let transport = ""
  if (["blue", "blea"].includes(type) || type.startsWith("bluetooth")) {
    transport = "蓝牙"
    icon = /airpods max/i.test(name) ? "airpodsmax" : /airpods pro/i.test(name) ? "airpodspro"
      : /airpods/i.test(name) ? "airpods" : /speaker|音箱|音响|soundlink|homepod/i.test(name)
      ? "hifispeaker.fill" : "headphones"
  } else if (type === "airp" || type === "airplay") {
    transport = "AirPlay"
    icon = "airplayaudio"
  } else if (type === "usb" || type === "usbaudio") {
    transport = "USB"
    icon = "cable.connector"
  } else if (type === "hdmi" || type === "dprt" || type === "thun") {
    transport = type === "hdmi" ? "HDMI" : type === "thun" ? "Thunderbolt" : "DisplayPort"
    icon = "display"
  } else if (type === "headphones" || /headphones|耳机/i.test(name)) {
    icon = "headphones"
  }
  return {icon, label: transport && !name.includes(transport) ? transport + " · " + name : name}
}

export async function currentDevice() {
  try { return describeOutput((await SharedAudioSession.currentRoute).outputs[0]) }
  catch { return describeOutput() }
}
