export type Inventory = {
  model?: string
  chip?: string
  arch: string
  build: string
  version?: string
  p?: string
  e?: string
  incomplete?: boolean
  disk?: Record<string, string>
  gpus?: { name: string; cores?: string; metal?: string }[]
  screens?: { name: string; pixels?: string; resolution?: string; internal: boolean }[]
  cycles?: number
  health?: string
  capacity?: string
  charger?: string
}

type Counters = Record<string, number[]>
export type Sample = {
  time: number
  boot?: number
  load: number[]
  errors: string[]
  ticks?: number[][]
  net?: Counters
  drives?: number[]
  brightness?: number | null
  memory?: { used: number; app: number; wired: number; compressed: number; cached: number; free: number }
  swap?: number[]
  gpu?: { usage?: number; render?: number; tiler?: number; memory?: number }[]
  energy?: { source: string; cpu?: number; gpu?: number; package?: number }
  sensors?: {
    cpu: Record<string, number>
    gpu: Record<string, number>
    fans: (number | null)[] | null
    watts?: number
  }
}
export type Point = {
  time: number
  cpu?: number
  gpu?: number
  ram?: number
  load?: number
  down?: number
  up?: number
  read?: number
  write?: number
  temp?: number
  gpuTemp?: number
  watts?: number
  cpuW?: number
  gpuW?: number
  rpm?: number
  packageW?: number
  swap?: number
}
export type Metric = Exclude<keyof Point, "time">
export type Usage = { busy: number; user: number; system: number; idle: number }
export type Readings = {
  point: Point
  cores: (Usage | undefined)[]
  total?: Usage
  interfaces: string[]
  received?: number
  sent?: number
  readOps?: number
  writeOps?: number
}

function usage([user, system, idle, nice]: number[]): Usage | undefined {
  const sum = user + system + idle + nice
  if (sum > 0) {
    return {
      busy: 100 - (idle * 100) / sum,
      user: ((user + nice) * 100) / sum,
      system: (system * 100) / sum,
      idle: (idle * 100) / sum,
    }
  }
}

function average(zones?: Record<string, number>) {
  const values = Object.values(zones ?? {})
  if (values.length) return values.reduce((a, b) => a + b, 0) / values.length
}

function max(values?: (number | undefined | null)[]) {
  const valid = values?.filter((v): v is number => v != null && Number.isFinite(v))
  if (valid?.length) return Math.max(...valid)
}

export function measure(s: Sample, last?: Sample): Readings {
  const dt = last ? s.time - last.time : 0
  if (dt <= 0 || dt > 35 || last?.boot !== s.boot) last = undefined
  const sum = [0, 0, 0, 0]
  const cores = (s.ticks ?? []).map((ticks, index) => {
    const old = last?.ticks?.[index]
    if (!old || ticks.some((v, i) => v < old[i])) return
    const delta = ticks.map((v, i) => v - old[i])
    delta.forEach((v, i) => (sum[i] += v))
    return usage(delta)
  })
  const total = usage(sum)
  // Do not double count tunnels, loopback or AirDrop alongside physical links.
  const interfaces = Object.keys(s.net ?? {}).filter((name) => /^en\d+$/.test(name))
  const bytes = (index: number, rate = false) => {
    if (!interfaces.length) return
    let value = 0,
      found = false
    for (const name of interfaces) {
      const current = s.net![name][index]
      const before = rate ? last?.net?.[name]?.[index] : 0
      if (before == null || before > current) continue
      value += current - before
      found = true
    }
    if (found) return rate ? value / dt : value
  }
  function rate(now?: number, old?: number) {
    if (now != null && old != null && now >= old) return (now - old) / dt
  }
  function power(key: "cpu" | "gpu" | "package") {
    if (!s.energy || s.energy.source !== last?.energy?.source) return
    const value = rate(s.energy[key], last.energy[key])
    // A stalled Energy Model counter can jump when the system wakes up.
    if (value != null && value < 1000 && (value > 0 || key === "gpu")) return value
  }
  const io = (i: number) => rate(s.drives?.[i], last?.drives?.[i])
  return {
    total,
    cores,
    interfaces,
    received: bytes(0),
    sent: bytes(1),
    readOps: io(2),
    writeOps: io(3),
    point: {
      time: s.time,
      cpu: total?.busy,
      gpu: max(s.gpu?.map((g) => g.usage)),
      ram: s.memory?.used,
      swap: s.swap?.[2],
      load: s.load[0],
      down: bytes(0, true),
      up: bytes(1, true),
      read: io(0),
      write: io(1),
      temp: average(s.sensors?.cpu),
      gpuTemp: average(s.sensors?.gpu),
      watts: s.sensors?.watts,
      rpm: max(s.sensors?.fans ?? []),
      cpuW: power("cpu"),
      gpuW: power("gpu"),
      packageW: power("package"),
    },
  }
}

export function appendPoint(history: Point[], point: Point) {
  const previous = history[history.length - 1]
  if (previous && (point.time <= previous.time || point.time - previous.time > 35)) return [point]
  return [...history.filter((p) => point.time - p.time <= 300), point].slice(-301)
}

export function parseVolumes(output: string) {
  return output.split("\n").flatMap((line) => {
    const fields = line.trim().split(/\s+/)
    if (!fields[0].startsWith("/dev/") || !(Number(fields[1]) > 0)) return []
    const path = fields.slice(8).join(" ")
    if (path !== "/" && path !== "/System/Volumes/Data" && !path.startsWith("/Volumes/")) return []
    return [
      {
        path,
        disk: fields[0],
        size: Number(fields[1]) * 1024,
        used: Number(fields[2]) * 1024,
        free: Number(fields[3]) * 1024,
      },
    ]
  })
}

export function parseProcesses(output: string) {
  const rows = output.split("\n").flatMap((line) => {
    const match = line.match(/^\s*(\d+)\s+([\d.]+)\s+(\d+)\s+(.+?)\s*$/)
    return match ? [{ pid: +match[1], cpu: +match[2], rss: +match[3] * 1024, name: match[4] }] : []
  })
  return {
    count: rows.length,
    cpu: [...rows].sort((a, b) => b.cpu - a.cpu).slice(0, 8),
    ram: rows.sort((a, b) => b.rss - a.rss).slice(0, 8),
  }
}
