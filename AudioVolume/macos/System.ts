import type { Adjustment, Sound } from "../shared/types"

export const access = {ready: false}

export function percent(n: number) {
  if (!Number.isFinite(n)) throw Error("音量无效")
  return Math.round(Math.max(0, Math.min(n, 100)))
}

// Maintain one in-flight command and merge any later slider and mute events.
export class SoundWriter {
  private pending?: Adjustment
  private running?: Promise<void>
  constructor(private apply: (patch: Adjustment) => Promise<Sound>,
              private report: (sound: Sound | null) => void) {}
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

export type OutputSnapshot = {
  id: number
  device: ReturnType<typeof describeOutput>
  sound: (Sound & {canMute: boolean}) | null
}

export function sameOutput(a: OutputSnapshot, b: OutputSnapshot) {
  return a.id === b.id && a.device.icon === b.device.icon && a.device.label === b.device.label &&
    a.sound?.level === b.sound?.level && a.sound?.muted === b.sound?.muted && a.sound?.canMute === b.sound?.canMute
}
