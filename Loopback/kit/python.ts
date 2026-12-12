import { Script } from "scripting"
import { openTunnel, type Tunnel, type Sample } from "./bridge"
import { toBase64 } from "../core/bytes"
import { tx } from "../core/i18n"
import { debugLog } from "../core/debug"
import { withTimeout } from "../core/stream"

export type PackageState = { name: string; version: string; state: "cached" | "bundled" | "downloaded" | "failed" | "pending" }
type Preflight = { ok: boolean; stage: string; python?: string; openssl?: string; packages: PackageState[]; error?: string }
let preflight: Preflight | undefined
type Measurement = { status: "running" } | { status: "failed"; error: string } | { status: "complete"; sample: Sample }
let measurement: Measurement | undefined
async function python(params: Record<string, string>) {
  const cache = (FileManager.applicationSupportDirectory || FileManager.documentsDirectory) + "/Loopback/python-wheels"
  const cwd = Script.directory + "/python"
  const result = await Python.runFile(cwd + "/probe.py", { cwd, queryParameters: { ...params, cache } })
  const marker = "CDTUNNEL_RESULT="
  const line = result.output.split(/\r?\n/).findLast(item => item.startsWith(marker))
  if (!line || result.exitCode !== 0) throw new Error(tx("Python 运行失败：", "Python failed: ") + (result.output.trim().split("\n").pop() || result.exitCode))
  const r = JSON.parse(line.slice(marker.length))
  if (params.mode === "preflight") return r as Preflight
  if (!r.ok) throw new Error([r.stage, r.error, r.serverAddress && `[${r.serverAddress}]:${r.serverRSDPort}`].filter(Boolean).join("\n"))
}


let note: [string, string] = ["", ""]
let failed = false
let busy = false
const listeners = new Set<() => void>()
function refresh() { for (const fn of listeners) fn() }
export function update(zh: string, en = zh) {
  note = [zh, en]
  if (zh) debugLog("session", en)
  refresh()
}
export function subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } }
export function snapshot() { return { note: tx(...note), busy: busy || measurement?.status === "running", failed, preflight, measurement } }

let tail: Promise<unknown> = Promise.resolve()
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const next = tail.then(job)
  tail = next.catch(() => undefined)
  return next
}

export function serial<T>(job: () => Promise<T>): Promise<T> {
  return enqueue(async () => {
    busy = true
    failed = false
    update("")
    try { return await job() }
    catch (e) {
      failed = true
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
  if (!checking) checking = preflightPython().finally(() => { checking = undefined })
  return checking
}
async function preflightPython() {
  preflight = undefined
  update("正在检测并准备 Python 包…", "Checking and preparing Python packages…")
  try {
    if (typeof Python === "undefined" || typeof Python.runFile !== "function") throw new Error(tx("当前版本缺少 Python.runFile", "Python.runFile is unavailable"))
    preflight = await withTimeout(python({ mode: "preflight" }), 90000, "Python preflight timed out")
    if (!preflight?.ok) throw new Error(preflight?.error || "Python preflight failed")
    update("Python 包检测通过", "Python packages verified")
  } catch (error) {
    if (!preflight) preflight = { ok: false, stage: "Python", packages: [], error: String(error) }
    throw error
  }
}

export async function startPython(host: string, port: number, key: Uint8Array) {
  update("正在建立 CDTunnel 并读取 RSD 服务列表…", "Opening CDTunnel and reading RSD services…")
  const tunnel = await openTunnel((bridgePort, token) => python({
    mode: "probe", host, port: String(port), psk: toBase64(key), bridgePort: String(bridgePort), token,
  }))
  measurement = undefined
  update(`已读取 ${tunnel.services.size} 项服务`, `Read ${tunnel.services.size} RSD services`)
  return tunnel
}

export function ended(error?: unknown) {
  measurement = undefined
  failed = !!error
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
      debugLog("benchmark", "Reading the RSD directory")
      const sample = await tunnel.benchmark()
      if (measurement !== running) return
      measurement = { status: "complete", sample }
      debugLog("benchmark", "Measurement complete")
    } catch (error) {
      if (measurement !== running) return
      const detail = error instanceof Error ? error.message : String(error)
      measurement = { status: "failed", error: detail }
      debugLog("benchmark", detail)
    } finally { refresh() }
  })
}

