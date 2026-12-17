import { createServer, type Socket } from "node:net"
import type { DiagnosticTrace, DiagnosticFields } from "./diagnostics"
import { safeError } from "./httpError"
import { channel } from "./httpChannel"
import { handleApi } from "./httpApi"
import type { HttpRuntime } from "./httpRuntime"
import { RawHttpServer } from "./rawHttp"

const [controlPort, key, proof, port, lan, runId] = process.argv.slice(2)
let owner: Socket | undefined
const control = createServer({ noDelay: true }, socket => {
  socket.setTimeout(4000, () => socket.destroy())
  let server: RawHttpServer
  let sequence = 0
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
  const send = channel(socket, (frame, data) => {
    // 只允许本次启动的主脚本接管。认证后关闭临时监听，保留已建立的连接。
    if (owner !== socket) {
      if (owner || frame.type !== "hello" || frame.key !== key) return socket.destroy()
      owner = socket
      socket.setTimeout(0)
      control.close()
      void start().catch(error => send({ type: "failed", message: error instanceof Error ? error.message : String(error) }))
      return
    }
    if (frame.type === "checkIdle") return send({ type: "activity", idleSince: server.idleSince, checked: true })
    if (frame.type !== "result") return socket.destroy()
    const request = pending.get(frame.id)
    if (!request) return
    pending.delete(frame.id)
    if (frame.error != null) request.reject(new Error(frame.error))
    else request.resolve(data ?? frame.value)
  })

  const host: HttpRuntime = {
    execution: "Node.start",
    port: Number(port),
    runId,
    call: ((op, ...args) => {
      return new Promise<unknown>((resolve, reject) => {
        if (socket.destroyed) return reject(new Error("主脚本连接已关闭"))
        const id = ++sequence
        pending.set(id, { resolve, reject })
        const body = args.at(-1) instanceof Uint8Array ? args.pop() as Uint8Array : undefined
        send({ type: "call", op, args, id }, body)
      })
    }) as HttpRuntime["call"],
    post(op, ...args) { send({ type: "call", op, args, id: 0 }) },
  }

  class WorkerTrace implements DiagnosticTrace {
    readonly id = String(++sequence)
    private finished = false
    constructor() {
      host.post("trace", this.id, ["start"])
    }
    setRequest(method: string, path: string) {
      const route = path === "/v1/models" || path === "/v1/chat/completions" ? path : ""
      host.post("trace", this.id, ["setRequest", method, route])
    }
    setChat(model: string, stream: boolean) { host.post("trace", this.id, ["setChat", model.slice(0, 81), stream]) }
    mark(stage: string, fields?: DiagnosticFields) {
      if ((stage === "http.body" || stage === "upstream.first_event") && typeof Thread !== "undefined")
        fields = { ...fields, mainThread: Thread.isMainThread }
      host.post("trace", this.id, ["mark", stage, fields])
    }
    fail(stage: string, error: unknown) { this.mark(stage, safeError(error)) }
    finish(outcome: "ok" | "error" | "closed", status?: number) {
      if (this.finished) return
      this.finished = true
      host.post("trace", this.id, ["finish", outcome, status])
    }
  }
  async function start() {
    server = new RawHttpServer((request, reply) => handleApi(host, request, reply),
      () => new WorkerTrace(), console.error, idleSince => send({ type: "activity", idleSince }))
    socket.on("close", () => {
      for (const request of pending.values()) request.reject(new Error("主脚本连接已关闭"))
      pending.clear()
      void server.stop()
    })
    await server.start(host.port, lan === "1")
    send({ type: "ready", proof, idleSince: server.idleSince })
  }
})
control.on("error", error => console.error(error.message))
control.listen({ host: "127.0.0.1", port: Number(controlPort) })
