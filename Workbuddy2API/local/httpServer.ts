import { createConnection, type Socket } from "node:net"
import { randomBytes } from "node:crypto"
import { channel, type Frame } from "./httpChannel"
import { safeError } from "./httpError"
import { createHttpHost } from "./httpHost"
import { handleApi } from "./httpApi"
import { newDiagnosticTrace } from "./diagnostics"
import type { HttpExecution, HttpRuntime } from "./httpRuntime"
import { RawHttpServer } from "./rawHttp"

export interface HttpServerHandle {
  readonly execution: HttpExecution
  readonly running: boolean
  readonly port: number | null
  readonly idleSince: number | null
  confirmIdle(): Promise<boolean>
  noteRequestActivity(): void
  stop(): Promise<void>
}

export async function startHttpServer(port: number, lan: boolean, runId: string,
  onExit: (reason: string) => void): Promise<HttpServerHandle> {
  const { operations, traces, dispose } = createHttpHost()
  function invoke(op: keyof typeof operations, args: unknown[]) {
    if (!Object.prototype.hasOwnProperty.call(operations, op)) throw new Error("未知 HTTP 操作")
    return (operations[op] as (...values: unknown[]) => unknown)(...args)
  }

  // 旧版宿主没有后台作业能力。复用相同的 HTTP 解析、路由、流式输出和空闲计时。
  async function startInScript(): Promise<HttpServerHandle> {
    const host: HttpRuntime = {
      execution: "ScriptFallback", port, runId,
      call: (async (op, ...args) => invoke(op, args)) as HttpRuntime["call"],
      post(op, ...args) { invoke(op, args) },
    }
    const server = new RawHttpServer(async (request, reply) => {
      const { trace } = reply
      if (trace) traces.set(trace.id, trace)
      try { await handleApi(host, request, reply) }
      finally { if (trace) traces.delete(trace.id) }
    }, newDiagnosticTrace)
    try { await server.start(port, lan) }
    catch (error) { dispose(); throw error }
    return {
      execution: host.execution, port,
      get running() { return server.running },
      get idleSince() { return server.idleSince },
      async confirmIdle() { return server.running && server.idleSince !== null },
      noteRequestActivity() { server.noteRequestActivity() },
      async stop() { try { dispose() } finally { await server.stop() } },
    }
  }

  if (typeof Node === "undefined" || typeof Node.start !== "function") return startInScript()

  const startupTimeout = new Error("HTTP 后台作业启动超时")
  let job: NodeJob | undefined
  let socket: Socket | undefined
  let running = false, closed = false
  let idleSince: number | null = null, lastAgent = 0
  let poll: (() => void) | undefined
  let checked: ((ok: boolean) => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let retry: ReturnType<typeof setTimeout> | undefined
  async function stop() {
    if (closed) return
    closed = true
    checked?.(false)
    running = false
    clearTimeout(timer)
    clearTimeout(retry)
    try {
      socket?.destroy()
      dispose()
    } finally { await job?.stop() }
  }
  try {
    // 后台作业只需 TCP 监听权限，连接由主脚本主动发起。独立的双向凭据仅本次有效。
    let controlPort = 49152 + randomBytes(2).readUInt16LE() % 16384
    if (controlPort === port) controlPort = controlPort === 65535 ? 49152 : controlPort + 1
    const key = randomBytes(24).toString("hex")
    const proof = randomBytes(24).toString("hex")
    await new Promise<void>((resolve, reject) => {
      function failed(reason: string) {
        if (closed) return
        if (running) {
          running = false
          onExit(reason)
        } else reject(new Error(reason))
      }
      // 编译、启动和握手共用期限，迟到的作业不能再接管端口。
      timer = setTimeout(() => reject(startupTimeout), 8_000)
      Node.start("./local/httpWorker.ts", {
        execution: "background",
        args: [String(controlPort), key, proof, String(port), lan ? "1" : "0", runId],
      }).then(handle => {
        if (closed) return handle.stop()
        job = handle
        job.wait().then(result => failed(`HTTP 后台作业退出（${result.exitCode}）`),
          () => failed("无法获取 HTTP 后台作业状态"))
        connect()
      }).catch(reject)
      function connect() {
        if (closed) return
        let conn: Socket
        try { conn = createConnection({ host: "127.0.0.1", port: controlPort, noDelay: true }) }
        catch (error) { reject(error); return }
        socket = conn
        const send = channel(conn, frameReceived)
        conn.on("connect", () => send({ type: "hello", key }))
        conn.on("close", () => {
          if (closed) return
          if (running) failed("HTTP 后台作业连接中断")
          else retry = setTimeout(connect, 60)
        })
        function frameReceived(frame: Frame, data?: Uint8Array) {
          if (closed) return
          if (!running) {
            if (frame.type === "failed") return failed(frame.message)
            if (frame.type !== "ready" || frame.proof !== proof) return failed("HTTP 后台作业身份校验失败")
            clearTimeout(timer)
            poll = () => send({ type: "checkIdle" })
            idleSince = frame.idleSince
            running = true
            resolve()
            return
          }
          if (frame.type === "activity") {
            idleSince = frame.idleSince
            if (frame.checked) checked?.(idleSince !== null)
            return
          }
          if (frame.type !== "call") return conn.destroy()
          const { op, args, id } = frame
          if (data) args.push(data)
          void (async () => {
            try {
              const value = await invoke(op, args)
              if (!id || closed) return
              if (value instanceof Uint8Array) send({ type: "result", id }, value)
              else send({ type: "result", id, value })
            } catch (error) {
              if (id) send({ type: "result", id, error: (error instanceof Error ? error.message : String(error)).slice(0, 4096) })
              else console.error("HTTP 宿主操作失败", op)
            }
          })()
        }
      }
    })
  } catch (error) {
    // 只在宿主明确不支持时回退，端口冲突、握手失败和超时仍需报告。
    if (!job && error !== startupTimeout) {
      clearTimeout(timer)
      const { code, name } = safeError(error)
      if (code === "ERR_NODE_START_UNAVAILABLE") return startInScript()
      dispose()
      throw new Error(`Node.start 启动失败（${code ?? name}）`)
    }
    await stop()
    throw error
  }
  return {
    execution: "Node.start",
    get running() { return running },
    port,
    get idleSince() { return idleSince === null ? null : Math.max(idleSince, lastAgent) },
    // 从挂起恢复时主脚本的活动快照可能滞后。仅在到期时向监听线程再确认一次。
    async confirmIdle() {
      if (!running || !poll || checked) return false
      return new Promise<boolean>(resolve => {
        const timeout = setTimeout(() => checked?.(false), 2000)
        checked = ok => { clearTimeout(timeout); checked = undefined; resolve(ok) }
        poll?.()
      })
    },
    noteRequestActivity() { lastAgent = Date.now() },
    stop,
  }
}
