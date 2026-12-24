import { uploadProgress } from "./uploadRate"
import { saveSpeed } from "./backend"
import { Script } from "scripting"
import { openTunnel, type Tunnel, type Sample, type UploadSample } from "./bridge"
import { toBase64 } from "../core/bytes"
import { tx } from "../core/i18n"
import { debugLog } from "../core/debug"
import { withTimeout } from "../core/stream"

export type PackageState = {
  name: string
  version: string
  state: "cached" | "installed" | "downloaded" | "failed" | "pending" | "installing"
}
export type Preflight = { ok: boolean; stage: string; python?: string; openssl?: string; packages: PackageState[]; error?: string }
let preflight: Preflight | undefined
type Measurement = { status: "running" } | { status: "failed"; error: string } | { status: "complete"; sample: Sample }
let measurement: Measurement | undefined
type UploadState = { running: boolean; sample?: UploadSample; bytesPerSecond?: number; error?: string }
let upload: UploadState | undefined
function packageCache() {
  return (FileManager.applicationSupportDirectory || FileManager.documentsDirectory) + "/Loopback/python-wheels"
}

async function python(params: Record<string, string>) {
  const cwd = Script.directory + "/python"
  const result = await Python.runFile(cwd + "/probe.py", { cwd, queryParameters: { ...params, cache: packageCache() } })
  const marker = "CDTUNNEL_RESULT="
  const line = result.output.split(/\r?\n/).findLast(item => item.startsWith(marker))
  if (!line || result.exitCode !== 0) throw new Error(tx("Python 运行失败：", "Python failed: ") + (result.output.trim().split("\n").pop() || result.exitCode))
  const r = JSON.parse(line.slice(marker.length))
  if (params.mode === "preflight") return r as Preflight
  if (!r.ok) throw new Error([r.stage, r.error, r.serverAddress && `[${r.serverAddress}]:${r.serverRSDPort}`].filter(Boolean).join("\n"))
}


let note: [string, string] = ["", ""]
let busy = false
const listeners = new Set<() => void>()
function refresh() { for (const fn of listeners) fn() }
export function update(zh: string, en = zh) {
  note = [zh, en]
  if (zh) debugLog("session", en)
  refresh()
}
export function subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } }
export function snapshot() {
  const preparing = !!checking
  return { note: tx(...note), busy: busy || preparing || measurement?.status === "running" || !!upload?.running, preparing, preflight, measurement, upload }
}

export function readyCount(report?: Preflight) {
  return report?.packages.filter(pkg => ["cached", "installed", "downloaded"].includes(pkg.state)).length ?? 0
}

let tail: Promise<unknown> = Promise.resolve()
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = tail.then(job)
  tail = next.catch(() => undefined)
  return next
}

export function serial<T>(job: () => Promise<T>): Promise<T> {
  return enqueue(async () => {
    busy = true
    update("")
    try { return await job() }
    catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      debugLog("error", detail)
      update(detail, /[\u3400-\u9fff]/.test(detail) ? "Operation failed. See the connection log for technical details." : detail)
      throw e
    }
    finally { busy = false; refresh() }
  })
}

let checking: Promise<void> | undefined
export function checkPython() {
  if (!checking) {
    checking = Promise.resolve().then(preflightPython).finally(() => {
      checking = undefined
      refresh()
    })
  }
  return checking
}

async function installNextPackage() {
  if (typeof Shell === "undefined" || typeof Shell.run !== "function") {
    throw new Error(tx("当前版本缺少 Shell.run，无法运行 pip。", "Installing with pip requires Shell.run."))
  }
  const cache = packageCache().replace(/'/g, "'\\''")
  const options = "--disable-pip-version-check --no-input --no-cache-dir --only-binary=:all: --no-deps --require-hashes --no-compile --upgrade"
    + ` --target '${cache}/site-packages' -r '${cache}/requirements.txt'`
  const run = (command: string) => Shell.run(command + " " + options, { timeout: 65 })
  let result = await run("pip install")
  // Some hosts expose pip as a Python module without the standalone command.
  if (!result.timedOut && !result.cancelled &&
      (result.exitCode === 127 || /(?:pip: (?:command )?not found|command not found: pip)/i.test(result.output))) {
    result = await run("python -m pip install")
  }
  if (result.cancelled) throw new Error(tx("pip 安装已取消", "pip installation cancelled"))
  if (result.timedOut) throw new Error(tx("pip 安装超时", "pip installation timed out"))
  if (result.exitCode !== 0) {
    const detail = result.output.trim().split(/\r?\n/).slice(-3).join("\n")
    throw new Error(detail || "pip exit " + result.exitCode)
  }
}

async function preflightPython() {
  preflight = undefined
  update("正在检测并准备 Python 包…", "Checking and preparing Python packages…")
  const completed = new Set<string>()
  let current: PackageState | undefined
  try {
    if (typeof Python === "undefined" || typeof Python.runFile !== "function") throw new Error(tx("当前版本缺少 Python.runFile", "Python.runFile is unavailable"))
    while (true) {
      // Only time out the read-only check. Shell.run has its own timeout,
      // so an expired UI timer cannot leave a second installer running.
      const report = await withTimeout(python({ mode: "preflight" }), 90000, "Python preflight timed out")
      if (!report) throw new Error("Python preflight failed")
      preflight = report
      for (const pkg of report.packages) {
        if (completed.has(pkg.name) && pkg.state === "installed") pkg.state = "downloaded"
      }
      if (report.error) throw new Error(report.error)
      if (report.ok) break
      current = report.packages.find(pkg => pkg.state === "pending")
      if (!current) throw new Error("Python preflight failed")
      if (completed.has(current.name)) throw new Error(tx("pip 安装后依赖仍不可用", "Package unavailable after pip install"))
      current.state = "installing"
      update(`正在用 pip 安装 ${current.name}…`, `Installing ${current.name} with pip…`)
      await installNextPackage()
      completed.add(current.name)
      update(`正在校验 ${current.name}…`, `Verifying ${current.name}…`)
    }
    update("Python 包检测通过", "Python packages verified")
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (!preflight) preflight = { ok: false, stage: "Python", packages: [] }
    if (current && !preflight.error) {
      current.state = "failed"
      preflight.error = tx(`安装 ${current.name} 失败`, `Failed to install ${current.name}`) + "\n" + message
    }
    preflight.error ??= message
    update(preflight.error)
    throw new Error(preflight.error)
  }
}

export async function startPython(host: string, port: number, key: Uint8Array) {
  update("正在建立 CDTunnel 并读取 RSD 服务列表…", "Opening CDTunnel and reading RSD services…")
  const tunnel = await openTunnel((bridgePort, token) => python({
    mode: "probe", host, port: String(port), psk: toBase64(key), bridgePort: String(bridgePort), token,
  }))
  measurement = undefined
  upload = undefined
  update(`已读取 ${tunnel.services.size} 项服务`, `Read ${tunnel.services.size} RSD services`)
  return tunnel
}

export function ended(error?: unknown) {
  measurement = undefined
  upload = undefined
  if (error) update(String(error), "Tunnel connection lost")
  else update("连接已结束", "Connection ended")
}

export function benchmark(tunnel: Tunnel) {
  if (snapshot().busy) return
  const running = { status: "running" } as const
  measurement = running
  refresh()
  return enqueue(async () => {
    try {
      debugLog("benchmark", "Measuring TCP connect and service check-in")
      const sample = await tunnel.benchmark()
      if (measurement !== running) return
      measurement = { status: "complete", sample }
      debugLog("benchmark", sample)
    } catch (error) {
      if (measurement !== running) return
      const detail = error instanceof Error ? error.message : String(error)
      measurement = { status: "failed", error: detail }
      debugLog("benchmark", detail)
    } finally { refresh() }
  })
}

export async function benchmarkUpload(tunnel: Tunnel) {
  if (snapshot().busy) return
  const current: UploadState = { running: true }
  upload = current
  debugLog("upload", "Starting an AFC upload test")
  refresh()
  try {
    const progress = uploadProgress()
    const result = await tunnel.uploadTest(sample => {
      if (upload !== current) return
      const update = progress(sample)
      if (!update) return
      current.bytesPerSecond = update.bytesPerSecond
      current.sample = sample
      refresh()
    })
    if (upload !== current) return
    current.sample = result
    current.error = result.failure
    if (tunnel.engine !== "lockdown" && result.done && !result.failure && !result.remaining && result.sent === result.total) {
      saveSpeed(tunnel.engine, result.sent, result.seconds)
    }
    debugLog("upload", result)
  } catch (error) {
    if (upload !== current) return
    current.error = error instanceof Error ? error.message : String(error)
    debugLog("upload", current.error)
  } finally {
    if (upload === current) {
      current.running = false
      refresh()
    }
  }
}
