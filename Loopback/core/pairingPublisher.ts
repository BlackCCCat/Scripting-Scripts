import { createServer, type Socket } from "node:net"
import { concat, utf8 } from "./bytes"
import { resolveLocalHostname } from "./bonjourHostname"
import { tx } from "./i18n"
import { debugLog } from "./debug"
import { logPairingOutput } from "./pairingDiagnostics"
import { equalBytes } from "./srp"
import { BufferedReader, withTimeout } from "./stream"
import { wrapSocket } from "./tcp"

export function canPairLocally() {
  return typeof Python !== "undefined" && typeof Python.runFile === "function"
}

export type LocalPublisher = (args: Record<string, string>) => Promise<ShellExecutionResult>

export type PairingSupport = "supported" | "unsupported" | "unknown"
let pendingCheck: Promise<ShellExecutionResult> | undefined

export async function checkLocalPairing(run: LocalPublisher, signal?: AbortSignal): Promise<PairingSupport> {
  if (!canPairLocally()) {
    debugLog("pairsetup", "Preflight: Python.runFile unavailable")
    return "unsupported"
  }
  try {
    // The Python queue can be busy. Share an outstanding check across quick
    // page changes, but never cache its result across network changes.
    pendingCheck ??= run({operation: "checkHostname"}).finally(() => { pendingCheck = undefined })
    const result = await withTimeout(pendingCheck, 10000, "Preflight timeout")
    const detail = logPairingOutput(result.output, result.exitCode)
    if (result.timedOut || result.cancelled || signal?.aborted) return "unknown"
    if (result.exitCode === 0 && /^\[pairdiag\] stage=localhost\r?$/m.test(result.output)) {
      const lookup = await resolveLocalHostname(signal ?? new AbortController().signal, "preflight")
      if (lookup.result === "local") return "supported"
      if (["cancelled", "timeout", "failed"].includes(lookup.result)) return "unknown"
      return "unsupported"
    }
    // Some hosts return no stdout on success. The worker still checks at pairing time.
    if (result.exitCode === 0) return "supported"
    if (detail === "RuntimeError No local Bonjour hostname" || detail === "RuntimeError NSProcessInfo unavailable") {
      return "unsupported"
    }
  } catch (error) {
    const denied = (error as { code?: string } | null)?.code === "SCRIPT_API_ACCESS_DENIED"
    debugLog("pairsetup", denied ? "Preflight: permission denied" : "Preflight: check unavailable or timed out")
    if (denied) return "unsupported"
  }
  return "unknown"
}

// Keep the resolved hostname out of Python arguments and logs. Only the
// authenticated worker can request it, and only before signaling readiness.
export async function publishLocal(port: number, txt: Record<string, string>, run: LocalPublisher,
  failed: (error: Error) => void, signal: AbortSignal) {
  const token = crypto.randomUUID()
  const expected = utf8(token)
  const peers = new Set<Socket>()
  let worker: Promise<void> | undefined
  let trusted: Socket | undefined
  let lookup: AbortController | undefined
  let stopped = false
  let ready!: () => void, rejectReady!: (error: Error) => void
  const started = new Promise<void>((resolve, reject) => { ready = resolve; rejectReady = reject })
  void started.catch(() => undefined)
  const timeout = tx("本机配对发布超时", "Local pairing publication timed out")
  const ended = tx("本机配对发布已中断", "Local pairing publication stopped")
  function fail(error: unknown) {
    if (stopped) return
    const reason = error instanceof Error ? error : new Error(String(error))
    rejectReady(reason)
    failed(reason)
  }
  const cancel = () => rejectReady(new Error(tx("已取消配对", "Pairing cancelled")))
  async function accept(socket: Socket) {
    if (stopped || trusted) { socket.destroy(); return }
    peers.add(socket)
    const stream = wrapSocket(socket)
    const reader = new BufferedReader(stream)
    try {
      const credential = await withTimeout(reader.readExact(expected.length), 3000, timeout)
      if (stopped || trusted || !equalBytes(credential, expected)) return
      trusted = socket
      await stream.write(utf8("Y"))
      let status = await reader.readExact(1)
      if (equalBytes(status, utf8("H"))) {
        if (stopped || signal.aborted) return
        debugLog("pairsetup", "NSProcessInfo=localhost source=Bonjour.resolve")
        lookup = new AbortController()
        const {hostname} = await resolveLocalHostname(lookup.signal, "pairing")
        if (stopped || signal.aborted) return
        if (!hostname) {
          fail(new Error(tx("无法解析本机 Bonjour 主机名，请查看配对日志。", "Could not resolve the Bonjour hostname. See the pairing log.")))
          return
        }
        const bytes = utf8(hostname)
        await stream.write(concat(Uint8Array.of(bytes.length), bytes))
        status = await reader.readExact(1)
      }
      if (!equalBytes(status, utf8("R"))) throw new Error(ended)
      ready()
    } catch {
      // Python.runFile reports the actual startup error on an early EOF.
      if (trusted === socket) socket.destroy()
    } finally {
      if (trusted !== socket) { peers.delete(socket); socket.destroy() }
    }
  }
  const server = createServer({noDelay: true}, socket => { void accept(socket) })
  server.maxConnections = 3
  server.on("error", fail)
  async function stop() {
    stopped = true
    lookup?.abort()
    for (const peer of peers) peer.destroy()
    if (server.listening) server.close()
    if (worker) await withTimeout(worker, 3000, ended).catch(() => undefined)
  }
  try {
    signal.throwIfAborted()
    signal.addEventListener("abort", cancel)
    await withTimeout(new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen({host: "127.0.0.1", port: 0}, () => {
        server.removeListener("error", reject)
        if (stopped) server.close()
        resolve()
      })
    }), 5000, timeout)
    const address = server.address()
    if (!address || typeof address === "string") throw new Error(ended)
    signal.throwIfAborted()
    const publishError = (detail: string) => new Error(tx("本机配对发布失败 · ", "Local pairing failed · ") + detail)
    worker = (async () => {
      let result: ShellExecutionResult
      try {
        result = await run({control: String(address.port), token, port: String(port), txt: JSON.stringify(txt)})
      } catch (error) {
        if (stopped) return
        const detail = logPairingOutput(String(error), "rejected")
        fail(publishError(detail || "Python.runFile"))
        return
      }
      const detail = logPairingOutput(result.output, result.exitCode)
      if (stopped) return
      fail(result.exitCode ? publishError(detail || `Python.runFile (exit ${result.exitCode})`) : new Error(ended))
    })()
    await withTimeout(started, 30000, timeout)
    return { stop }
  } catch (error) {
    await stop()
    throw error
  } finally {
    signal.removeEventListener("abort", cancel)
  }
}
