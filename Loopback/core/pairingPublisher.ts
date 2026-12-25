import { createServer, type Socket } from "node:net"
import { utf8 } from "./bytes"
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

export async function checkLocalPairing(run: LocalPublisher): Promise<PairingSupport> {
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
    if (result.timedOut || result.cancelled) return "unknown"
    // Some hosts return no stdout on success. This mode exits normally only
    // after the same hostname validation used by the real publisher.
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

// The worker receives only the public TXT record, listener port and a one-use
// control token. Its lifetime is bounded by this socket and its own deadline.
export async function publishLocal(port: number, txt: Record<string, string>, run: LocalPublisher,
  failed: (error: Error) => void, signal: AbortSignal) {
  const token = crypto.randomUUID()
  const expected = utf8(token)
  const peers = new Set<Socket>()
  let worker: Promise<void> | undefined
  let trusted: Socket | undefined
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
      if (!equalBytes(await reader.readExact(1), utf8("R"))) throw new Error(ended)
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
