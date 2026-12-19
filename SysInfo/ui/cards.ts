import type { Color } from "scripting"
import type { Metric } from "../metrics"
import type { State } from "../monitor"

type NumberValue = number | undefined | null
export const dash = "—"
export function number(v: NumberValue, unit = "", digits = 0) {
  return v == null || !Number.isFinite(v) ? dash : v.toFixed(digits) + unit
}
export const percent = (v: NumberValue) => number(v, "%", 1)
export const temp = (v: NumberValue) => number(v, " °C", 1)
export const power = (v: NumberValue) => number(v, " W", 2)
export function bytes(v: NumberValue, base = 1024) {
  if (v == null || v < 0 || !Number.isFinite(v)) return dash
  let i = 0
  while (v >= base && i < 4) {
    v /= base
    i++
  }
  return number(
    v,
    " " + ["B", "KB", "MB", "GB", "TB"][i],
    i < 1 || v >= 100 || v % 1 === 0 ? 0 : v < 10 ? 2 : 1,
  )
}
const speed = (v: NumberValue) => (v == null ? dash : bytes(v, 1000) + "/s")
export function uptime(s: State) {
  if (!s.sample?.boot) return dash
  const minutes = Math.floor((s.sample.time - s.sample.boot) / 60)
  return (
    (minutes >= 1440 ? Math.floor(minutes / 1440) + " 天 " : "") +
    (Math.floor(minutes / 60) % 24) +
    " 小时 " +
    (minutes % 60) +
    " 分"
  )
}
export const thermal = { nominal: "正常", fair: "温热", serious: "严重", critical: "危急", unknown: "未知" }
const connection = { wifi: "Wi-Fi", wiredEthernet: "以太网", cellular: "蜂窝", loopback: "回环", other: "其他" }
export const pathName = (s: State) =>
  s.path?.interfaces.map((i) => connection[i]).join(" · ") ||
  (s.path?.status === "unsatisfied" ? "未连接" : "网络接口")
export type Row = [string, string]
export type Card = {
  id: string
  title: string
  icon: string
  color: Color
  value: string
  left: string
  right: string
  rows: () => Row[]
  chart?: Metric
  secondary?: Metric
  fraction?: number
  symbol?: string
}

function rank(s: State, by: "cpu" | "ram"): Row[] {
  return (s.processes?.[by] ?? []).map((p) => [
    p.name + " · " + p.pid,
    by === "cpu" ? percent(p.cpu) : bytes(p.rss),
  ])
}

export function about(s: State): Card {
  const d = s.device,
    info = s.inventory
  return {
    id: "about",
    title: "关于本机",
    icon: "desktopcomputer",
    color: "systemBlue",
    value: info?.model ?? d.model,
    left: info?.chip ?? d.model,
    right: "macOS " + d.os,
    rows: () => [
      ["型号标识", d.model],
      ["芯片", info?.chip ?? dash],
      ["架构", info?.arch ?? dash],
      ["物理内存", bytes(d.ram)],
      ["macOS", d.os + "  " + (info?.version ?? "")],
      ["Darwin", info?.build ?? dash],
      ["运行时间", uptime(s)],
      ["热状态", thermal[d.thermal]],
      ["Scripting", Device.appVersion + " (" + Device.appBuildNumber + ")"],
      ["采集器", s.runtime === "system" ? "系统 Python" : s.runtime === "bundled" ? "内置 Python" : dash],
      ...(Object.entries(s.errors) as Row[]),
    ],
  }
}

export function cards(s: State): Card[] {
  const { sample: a, device: d, readings: r, inventory: h, supply } = s
  const p = r?.point,
    mem = a?.memory,
    gpu = h?.gpus?.[0],
    fans = a?.sensors?.fans
  const disk =
    s.volumes?.find((v) => v.path === "/System/Volumes/Data") ?? s.volumes?.find((v) => v.path === "/")
  const pixels = d.pixels ? d.pixels.width + " × " + d.pixels.height : dash
  const charging = supply?.charging || d.state === "charging"
  const battery = charging
    ? "充电中"
    : supply?.full || d.state === "full"
      ? "已充满"
      : supply?.ac
        ? "未充电"
        : d.state === "unplugged"
          ? "放电中"
          : "状态未知"
  const batteryPower = supply?.ac ? "已接电源" : supply ? "电池供电" : "电池"
  const cores = r?.cores.length ? r.cores.length + " 核心" : dash
  const cpuType = h?.p && h.e ? h.p + " 性能核 · " + h.e + " 能效核" : cores
  const unsupported = s.blocked ? "采集受限" : a ? "未返回读数" : "正在读取"
  const temps = (zones?: Record<string, number>): Row[] =>
    Object.entries(zones ?? {}).map(([k, v]) => [k, temp(v)])
  const list: Card[] = [
    {
      id: "cpu",
      title: "CPU",
      icon: "cpu",
      color: "systemBlue",
      value: percent(p?.cpu),
      left: cores,
      right: "近 60 秒",
      chart: "cpu",
      rows: () => [
        ["芯片", h?.chip ?? dash],
        ["核心", cpuType],
        ["用户", percent(r?.total?.user)],
        ["系统", percent(r?.total?.system)],
        ["空闲", percent(r?.total?.idle)],
        ["热状态", thermal[d.thermal]],
        ["CPU 功耗", power(p?.cpuW)],
        ["平均温度", temp(p?.temp)],
      ],
    },
    {
      id: "ram",
      title: "内存",
      icon: "memorychip",
      color: "systemPurple",
      value: bytes(p?.ram),
      left: "已用（估算）",
      right: "共 " + bytes(d.ram),
      chart: "ram",
      rows: () => [
        ["物理内存", bytes(d.ram)],
        ["App 内存（估算）", bytes(mem?.app)],
        ["联动内存", bytes(mem?.wired)],
        ["压缩内存", bytes(mem?.compressed)],
        ["缓存文件", bytes(mem?.cached)],
        ["空闲页", bytes(mem?.free)],
        ["Scripting 进程", bytes(d.process)],
        ["驻留内存排行", "RSS"],
        ...rank(s, "ram"),
      ],
    },
    {
      id: "net",
      title: "网络",
      icon: "wifi",
      color: "systemTeal",
      value: "↓ " + speed(p?.down),
      left: pathName(s),
      right: "↑ " + speed(p?.up),
      chart: "down",
      secondary: "up",
      rows: () => [
        ["接入类型", pathName(s)],
        [
          "路径",
          s.path
            ? { satisfied: "可用", unsatisfied: "不可用", requiresConnection: "待连接", unknown: "未知" }[
                s.path.status
              ]
            : dash,
        ],
        ["低数据模式", s.path ? (s.path.isConstrained ? "开" : "关") : dash],
        ["高成本连接", s.path ? (s.path.isExpensive ? "是" : "否") : dash],
        ["上传速度", speed(p?.up)],
        ["物理接口累计接收", bytes(r?.received, 1000)],
        ["物理接口累计发送", bytes(r?.sent, 1000)],
        ...Object.entries(s.addresses ?? {}).flatMap(([name, entries]) =>
          entries
            .filter((e) => !e.isInternal)
            .map(
              (e): Row => [name + " · " + e.family, e.cidr ?? e.address + (e.netmask ? " / " + e.netmask : "")],
            ),
        ),
      ],
    },
    {
      id: "gpu",
      title: "GPU",
      icon: "square.3.layers.3d",
      color: "systemIndigo",
      value: percent(p?.gpu),
      left: gpu?.cores ? gpu.cores + " 核心" : "图形处理器",
      right: gpu?.metal ?? "",
      chart: "gpu",
      rows: () => [
        ["GPU 功耗", power(p?.gpuW)],
        ["平均温度", temp(p?.gpuTemp)],
        ...(h?.gpus ?? []).flatMap((g): Row[] => [
          ["型号", g.name],
          ["核心", g.cores ?? dash],
          ["Metal 支持", g.metal ?? dash],
        ]),
        ...(a?.gpu ?? []).flatMap((g, i): Row[] => [
          ["设备 " + (i + 1), percent(g.usage)],
          ["渲染", percent(g.render)],
          ["分块处理", percent(g.tiler)],
          ["系统内存占用", bytes(g.memory)],
        ]),
      ],
    },
    {
      id: "disk",
      title: "存储",
      icon: "internaldrive",
      color: "systemOrange",
      value: bytes(disk?.free, 1000),
      left: "可用",
      right: "共 " + bytes(disk?.size, 1000),
      fraction: disk ? 1 - disk.free / disk.size : undefined,
      rows: () => [
        ["文件系统", h?.disk?.["File System Personality"] ?? dash],
        ["协议", h?.disk?.Protocol ?? dash],
        ["SMART", h?.disk?.["SMART Status"] ?? dash],
        ["固态硬盘", h?.disk?.["Solid State"] ?? dash],
        ...(s.volumes ?? []).flatMap((v): Row[] => [
          [v.path, v.disk],
          ["卷已用 / 可用", bytes(v.used, 1000) + " / " + bytes(v.free, 1000)],
        ]),
      ],
    },
    {
      id: "io",
      title: "磁盘读写",
      icon: "arrow.left.arrow.right",
      color: "systemBrown",
      value: speed(p?.read),
      left: "读取",
      right: "写入 " + speed(p?.write),
      chart: "read",
      secondary: "write",
      rows: () => [
        ["读取", speed(p?.read)],
        ["写入", speed(p?.write)],
        ["读操作", number(r?.readOps, " 次/秒")],
        ["写操作", number(r?.writeOps, " 次/秒")],
        ["累计读取", bytes(a?.drives?.[0], 1000)],
        ["累计写入", bytes(a?.drives?.[1], 1000)],
      ],
    },
    {
      id: "battery",
      title: "电池",
      icon: charging ? "battery.100.bolt" : "battery.75",
      color: "systemGreen",
      value: d.battery < 0 ? "无内建电池" : number(d.battery * 100, "%"),
      left: batteryPower,
      right: battery,
      fraction: d.battery < 0 ? undefined : d.battery,
      rows: () => [
        ["供电", batteryPower],
        ["状态", battery],
        ["剩余时间", supply?.remaining ?? "系统未估算"],
        ["健康状态", h?.health === "Good" ? "正常" : (h?.health ?? dash)],
        ["最大容量", h?.capacity ?? dash],
        ["循环次数", number(h?.cycles)],
        ["适配器额定功率", supply?.ac && h?.charger ? h.charger + " W" : dash],
        ["低电量模式", d.low ? "开" : "关"],
      ],
    },
    {
      id: "display",
      title: "显示器",
      icon: "display",
      color: "systemIndigo",
      value: pixels,
      symbol: h?.screens?.length === 1 && h.screens[0].internal ? "laptopcomputer" : "display",
      left: h?.screens?.length === 1 && h.screens[0].internal ? "内建显示屏" : "窗口所在屏幕",
      right: d.hz ? "最高 " + d.hz + " Hz" : dash,
      rows: () => [
        ["逻辑尺寸", d.screen.width + " × " + d.screen.height + " pt"],
        ["缩放", number(d.screen.scale, "×", 1)],
        ["最高刷新率", number(d.hz, " Hz")],
        ...(h?.screens ?? []).flatMap((v): Row[] => [
          [v.internal ? "内建显示器" : v.name, v.pixels ?? dash],
          ["显示模式", v.resolution ?? dash],
        ]),
      ],
    },
    {
      id: "temp",
      title: "温度",
      icon: "thermometer.medium",
      color: "systemRed",
      value: temp(p?.temp),
      left: "CPU 平均",
      right: "GPU " + temp(p?.gpuTemp),
      chart: "temp",
      secondary: "gpuTemp",
      rows: () => [
        ["热状态", thermal[d.thermal]],
        ["CPU 温区平均", temp(p?.temp)],
        ["GPU 温区平均", temp(p?.gpuTemp)],
        ...temps(a?.sensors?.cpu),
        ...temps(a?.sensors?.gpu),
      ],
    },
    {
      id: "fan",
      title: "风扇",
      icon: "fanblades",
      color: "systemCyan",
      value: fans?.length === 0 ? "无风扇" : number(p?.rpm, " RPM"),
      left: fans?.length ? fans.length + " 个风扇" : fans ? "被动散热" : unsupported,
      right: p?.rpm === 0 ? "停转" : p?.rpm ? "最高转速" : "",
      chart: "rpm",
      rows: () => [
        ["系统热状态", thermal[d.thermal]],
        ...(fans ?? []).map((v, i): Row => ["风扇 " + (i + 1), number(v, " RPM")]),
      ],
    },
    {
      id: "power",
      title: "功耗",
      icon: "bolt.fill",
      color: "systemOrange",
      value: power(p?.watts ?? p?.packageW),
      left: p?.watts != null ? "整机" : "芯片",
      right: "CPU " + power(p?.cpuW),
      chart: p?.watts != null ? "watts" : "packageW",
      rows: () => [
        ["整机 · SMC", power(p?.watts)],
        ["芯片总功耗", power(p?.packageW)],
        ["CPU", power(p?.cpuW)],
        ["GPU", power(p?.gpuW)],
        ["能量来源", a?.energy?.source ?? dash],
        ["低电量模式", d.low ? "开" : "关"],
      ],
    },
    {
      id: "process",
      title: "进程",
      icon: "list.bullet.rectangle",
      color: "systemBlue",
      value: number(s.processes?.count, " 个"),
      left: "CPU 最高",
      right: s.processes?.cpu[0]?.name ?? dash,
      symbol: "waveform.path.ecg",
      rows: () => [["CPU 排行", "单核为 100%"], ...rank(s, "cpu"), ["内存排行", "RSS"], ...rank(s, "ram")],
    },
    {
      id: "cores",
      title: "逐核负载",
      icon: "cpu.fill",
      color: "systemBlue",
      value: cores,
      left: cpuType,
      right: "",
      rows: () => (r?.cores ?? []).map((v, i) => ["核心 " + (i + 1), percent(v?.busy)]),
    },
    {
      id: "load",
      title: "系统负载",
      icon: "gauge.with.dots.needle.67percent",
      color: "systemPurple",
      value: number(p?.load, "", 2),
      left: "1 分钟",
      right: "5 分钟  " + number(a?.load[1], "", 2),
      chart: "load",
      rows: () => [1, 5, 15].map((v, i) => [v + " 分钟平均负载", number(a?.load[i], "", 2)]),
    },
    {
      id: "swap",
      title: "交换空间",
      icon: "arrow.triangle.2.circlepath",
      color: "systemMint",
      value: bytes(p?.swap),
      left: "已用",
      right: "共 " + bytes(a?.swap?.[0]),
      fraction: a?.swap ? (a.swap[0] ? a.swap[2] / a.swap[0] : 0) : undefined,
      rows: () => [
        ["总量", bytes(a?.swap?.[0])],
        ["已用", bytes(p?.swap)],
        ["可用", bytes(a?.swap?.[1])],
        ["压缩内存", bytes(mem?.compressed)],
      ],
    },
    {
      id: "light",
      title: "屏幕亮度",
      icon: "sun.max.fill",
      color: "systemOrange",
      value: number(s.brightness, "%"),
      left: "主显示器",
      right: s.brightness == null ? unsupported : "只读",
      fraction: s.brightness == null ? undefined : s.brightness / 100,
      rows: () => [
        ["主屏亮度", number(s.brightness, "%")],
        ["数据来源", "DisplayServices"],
        ["外接显示器", "部分型号不提供读数"],
      ],
    },
  ]
  return list.filter((c) => c.id !== "battery" || d.battery >= 0 || h?.cycles != null)
}
