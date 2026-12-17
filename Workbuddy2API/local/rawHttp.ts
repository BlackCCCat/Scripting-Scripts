import { createServer, type Server, type Socket } from "node:net"
import type { DiagnosticTrace } from "./diagnostics"

const MAX_BODY = 8 * 1024 * 1024
const MAX_HEADERS = 16 * 1024
const HEADER_END = "\r\n\r\n"
const MAX_WIRE_BODY = MAX_BODY + 64 * 1024
const CHUNK_PAGE = 16 * 1024
const REQUEST_IDLE_TIMEOUT = 60_000
const RESPONSE_IDLE_TIMEOUT = 610_000

function quietly(action: () => void, onError?: (error: unknown) => void) {
  try { action() } catch (error) { if (onError) { try { onError(error) } catch { } } }
}

export type HttpInput = { method: string; path: string; body: string }

export class HttpReply {
  private sent = false
  private ended = false
  private writing: Promise<void> = Promise.resolve()
  readonly controller = new AbortController()
  private bytesWritten = 0
  private writes = 0
  private readonly encoder = new TextEncoder()

  constructor(private readonly socket: Socket, readonly trace: DiagnosticTrace | null = null) {
    socket.on("close", () => quietly(() => {
      this.controller.abort()
      if (!this.ended) trace?.mark("socket.closed", { bytesWritten: this.bytesWritten, writes: this.writes })
      trace?.finish("closed")
    }, error => trace?.fail("client.abort", error)))
    socket.on("error", error => quietly(() => trace?.fail("socket.error", error)))
  }

  private closeSocket() {
    quietly(() => { if (!this.socket.destroyed) this.socket.end() }, error => this.trace?.fail("downstream.end", error))
  }

  destroy() {
    quietly(() => { if (!this.socket.destroyed) this.socket.destroy() }, error => this.trace?.fail("downstream.destroy", error))
  }

  get headersSent() { return this.sent }
  get signal() { return this.controller.signal }

  private write(data: string): Promise<void> {
    const action = this.writing.then(async () => {
      const bytes = this.encoder.encode(data)
      for (let offset = 0; offset < bytes.length; offset += 64 * 1024) {
        if (this.socket.destroyed) throw new Error("客户端连接已关闭")
        await new Promise<void>((resolve, reject) => {
          try { this.socket.write(bytes.subarray(offset, offset + 64 * 1024), error => error ? reject(error) : resolve()) }
          catch (error) { reject(error) }
        })
        this.writes++
        this.bytesWritten += Math.min(64 * 1024, bytes.length - offset)
      }
    })
    this.writing = action.catch(() => {})
    void action.catch(error => this.trace?.fail("downstream.write", error))
    return action
  }

  async json(status: number, value: unknown) {
    if (this.sent) return
    const body = JSON.stringify(value)
    const bodyBytes = Buffer.byteLength(body)
    this.sent = true
    this.trace?.mark("downstream.headers", { status, bodyBytes })
    await this.write(`HTTP/1.1 ${status} ${status === 200 ? "OK" : "Error"}\r\nContent-Type: application/json; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: ${bodyBytes}\r\nConnection: close\r\n\r\n${body}`)
    this.ended = true
    this.trace?.mark("downstream.completed", { bytesWritten: this.bytesWritten, writes: this.writes })
    this.trace?.finish(status < 400 ? "ok" : "error", status)
    this.closeSocket()
  }

  async startEvents() {
    if (this.sent) return
    this.sent = true
    this.trace?.mark("downstream.headers", { status: 200, stream: true })
    await this.write("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nCache-Control: no-store\r\nX-Accel-Buffering: no\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n")
  }

  async event(value: unknown) {
    await this.chunk(`data: ${typeof value === "string" ? value : JSON.stringify(value)}\n\n`)
  }

  // 只合并同次读取已到达的事件，不跨读取等待，保留每条 SSE 的空行分隔。
  async events(values: readonly unknown[]) {
    if (values.length === 1) return this.event(values[0])
    let body = ""
    for (const value of values) {
      body += `data: ${JSON.stringify(value)}\n\n`
      if (body.length >= 16 * 1024) {
        await this.chunk(body)
        body = ""
      }
    }
    if (body) await this.chunk(body)
  }

  async comment() { await this.chunk(": keep-alive\n\n") }

  private async chunk(body: string) {
    if (!this.sent || this.ended) throw new Error("事件流已结束")
    await this.write(`${Buffer.byteLength(body).toString(16)}\r\n${body}\r\n`)
  }

  async endEvents(outcome: "ok" | "error" = "ok") {
    if (this.ended || this.socket.destroyed) return
    try {
      if (!this.sent) return this.destroy()
      await this.event("[DONE]")
      this.ended = true
      await this.write("0\r\n\r\n")
      this.trace?.mark("downstream.completed", { bytesWritten: this.bytesWritten, writes: this.writes })
      this.trace?.finish(outcome, 200)
      this.closeSocket()
    } catch (error) {
      quietly(() => this.trace?.fail("downstream.end_events", error))
      this.ended = true
      this.destroy()
    }
  }

  async fail(error: unknown) {
    quietly(() => this.trace?.fail("gateway.unhandled", error))
    if (this.ended) return
    try {
      if (this.headersSent) {
        await this.event({ error: { message: error instanceof Error ? error.message : String(error), type: "api_error" } })
        await this.endEvents("error")
      } else await this.json(500, { error: { message: "服务内部错误", type: "api_error" } })
    } catch (error) { quietly(() => this.trace?.fail("gateway.reply_failed", error)); this.destroy() }
  }
}

type BodyReader = (incoming: Buffer) => Buffer | null

function fixedBodyReader(length: number): BodyReader {
  const body = Buffer.allocUnsafe(length)
  let written = 0
  return incoming => {
    const count = Math.min(length - written, incoming.length)
    if (count) body.set(incoming.subarray(0, count), written)
    written += count
    return written === length ? body : null
  }
}

function chunkedBodyReader(): BodyReader {
  // Fixed pages keep tiny HTTP chunks from retaining a separate Buffer view each.
  const pages: Buffer[] = []
  let size = 0, remaining = 0
  let state: "size" | "data" | "dataEnd" | "finalEnd" = "size"
  let hasDigit = false, extension = false, sawCR = false

  return incoming => {
    let offset = 0
    while (offset < incoming.length) {
      if (state === "data") {
        const pageOffset = size % CHUNK_PAGE
        if (pageOffset === 0) pages.push(Buffer.allocUnsafe(CHUNK_PAGE))
        const count = Math.min(remaining, incoming.length - offset, CHUNK_PAGE - pageOffset)
        pages[pages.length - 1].set(incoming.subarray(offset, offset + count), pageOffset)
        offset += count
        size += count
        remaining -= count
        if (remaining === 0) state = "dataEnd"
        continue
      }

      const byte = incoming[offset++]
      if (state === "dataEnd" || state === "finalEnd") {
        if (byte !== (sawCR ? 10 : 13))
          throw new Error(state === "finalEnd" ? "不支持请求尾部字段" : "分块请求格式错误")
        sawCR = !sawCR
        if (sawCR) continue
        if (state === "finalEnd") {
          const body = Buffer.allocUnsafe(size)
          for (let position = 0; position < size; position += CHUNK_PAGE)
            body.set(pages[position / CHUNK_PAGE].subarray(0, size - position), position)
          return body
        }
        state = "size"
      } else if (sawCR && byte === 10) {
        state = remaining === 0 ? "finalEnd" : "data"
        hasDigit = extension = sawCR = false
      } else if (extension) {
        sawCR = byte === 13
      } else {
        if (sawCR) throw new Error("分块请求格式错误")
        if (hasDigit && byte === 13) sawCR = true
        else if (hasDigit && byte === 59) extension = true
        else {
          const lower = byte | 32
          const digit = byte >= 48 && byte <= 57 ? byte - 48 : lower >= 97 && lower <= 102 ? lower - 87 : -1
          if (digit < 0) throw new Error("分块请求格式错误")
          hasDigit = true
          remaining = remaining * 16 + digit
          if (size + remaining > MAX_BODY) throw new Error("请求体超过 8 MB")
        }
      }
    }
    return null
  }
}

export class RawHttpServer {
  private readonly peers = new Set<Socket>()
  private readonly pendingRequests = new Set<Socket>()
  private readonly server: Server
  private lastRequestAt = 0

  constructor(
    private readonly handler: (input: HttpInput, reply: HttpReply) => Promise<void>,
    private readonly traceFactory: () => DiagnosticTrace | null = () => null,
    private readonly reportIssue: (stage: string, error: unknown) => void = console.error,
    private readonly activityChanged?: (idleSince: number | null) => void,
  ) {
    this.server = createServer({ noDelay: true, allowHalfOpen: true }, socket => this.accept(socket))
    this.server.on("error", error => this.reportIssue("server.error", error))
  }

  get running() { return this.server.listening }
  get idleSince() { return this.pendingRequests.size ? null : this.lastRequestAt }
  noteRequestActivity() { this.lastRequestAt = Date.now() }
  get port() {
    const address = this.server.address()
    return address && typeof address !== "string" ? address.port : null
  }

  async start(port: number, lan: boolean) {
    await new Promise<void>((resolve, reject) => {
      const fail = (error: Error) => { this.server.removeListener("error", fail); reject(error) }
      this.server.once("error", fail)
      this.server.listen({ port, host: lan ? "0.0.0.0" : "127.0.0.1" }, () => {
        this.server.removeListener("error", fail)
        this.noteRequestActivity()
        resolve()
      })
    })
  }

  async stop() {
    const closed = this.server.listening ? new Promise<void>(resolve => this.server.close(() => resolve())) : Promise.resolve()
    for (const peer of this.peers) quietly(() => peer.destroy(), error => this.reportIssue("server.stop", error))
    this.peers.clear()
    await Promise.race([closed, new Promise<void>(resolve => setTimeout(resolve, 3_000))])
  }

  private accept(socket: Socket) {
    this.peers.add(socket)
    let countsAsActivity = false
    const finishRequest = () => {
      if (!this.pendingRequests.delete(socket)) return
      if (countsAsActivity) this.noteRequestActivity()
      if (!this.pendingRequests.size) this.activityChanged?.(this.lastRequestAt)
    }
    socket.on("close", () => {
      this.peers.delete(socket)
      finishRequest()
    })
    socket.on("error", () => {})
    const reply = new HttpReply(socket, this.traceFactory())
    const idle = (ms: number) => quietly(() => socket.setTimeout(ms, () => { reply.trace?.mark("socket.idle_timeout"); reply.destroy() }), error => reply.trace?.fail("socket.timeout", error))
    idle(REQUEST_IDLE_TIMEOUT)
    let pendingHead: Buffer | null = null
    let headLength = 0
    let readBody: BodyReader | null = null
    let wireBodyBytes = 0
    let method = "", path = "", received = false, receiving = false
    socket.on("end", () => { if (!received) reply.destroy() })
    socket.on("data", data => {
      if (received) return
      try {
        const incoming = typeof data === "string" ? Buffer.from(data) : data
        if (!receiving && incoming.length) {
          receiving = true
          this.pendingRequests.add(socket)
          if (this.pendingRequests.size === 1) this.activityChanged?.(null)
        }
        let payload = incoming
        if (!readBody) {
          let head = incoming.subarray(0, MAX_HEADERS + HEADER_END.length)
          let headersEnd = pendingHead ? -1 : head.indexOf(HEADER_END)
          if (headersEnd < 0) {
            pendingHead ??= Buffer.allocUnsafe(MAX_HEADERS + HEADER_END.length)
            const count = Math.min(incoming.length, pendingHead.length - headLength)
            pendingHead.set(incoming.subarray(0, count), headLength)
            head = pendingHead.subarray(0, headLength + count)
            headersEnd = head.indexOf(HEADER_END, Math.max(0, headLength - HEADER_END.length + 1))
            if (headersEnd < 0) {
              headLength += count
              if (headLength > MAX_HEADERS && ![1, 2, 3].some(length => {
                const start = headLength - length
                return start <= MAX_HEADERS && head.toString("latin1", start) === HEADER_END.slice(0, length)
              })) throw new Error("请求头过大")
              return
            }
          }
          payload = incoming.subarray(headersEnd + HEADER_END.length - headLength)
          pendingHead = null
          const [first, ...lines] = head.toString("latin1", 0, headersEnd).split("\r\n")
          const match = /^(GET|POST) (\/[^\s]*) HTTP\/1\.[01]$/.exec(first)
          if (!match) throw new Error("仅支持 HTTP/1.0 或 HTTP/1.1 GET/POST")
          method = match[1]
          path = match[2].split("?", 1)[0]
          reply.trace?.setRequest(method, path)
          const headers = new Map<string, string>()
          for (const line of lines) {
            const colon = line.indexOf(":")
            if (colon <= 0) throw new Error("请求头格式错误")
            const name = line.slice(0, colon).toLowerCase()
            if (headers.has(name)) throw new Error("重复请求头不受支持")
            headers.set(name, line.slice(colon + 1).trim())
          }
          const chunked = headers.get("transfer-encoding")?.toLowerCase() === "chunked"
          if (headers.has("transfer-encoding") && !chunked || chunked && headers.has("content-length")) throw new Error("请求体编码不受支持")
          const length = headers.get("content-length") ?? "0"
          if (!chunked && !/^\d+$/.test(length)) throw new Error("Content-Length 无效")
          const bodyLength = chunked ? 0 : Number(length)
          if (!Number.isSafeInteger(bodyLength) || bodyLength > MAX_BODY) throw new Error("请求体超过 8 MB")
          readBody = chunked ? chunkedBodyReader() : fixedBodyReader(bodyLength)
          if (headers.get("expect")?.toLowerCase() === "100-continue") socket.write("HTTP/1.1 100 Continue\r\n\r\n")
        }
        wireBodyBytes += payload.length
        if (wireBodyBytes > MAX_WIRE_BODY) throw new Error("请求体超过 8 MB")
        const complete = readBody(payload)
        if (!complete) return
        received = true
        countsAsActivity = method === "GET" && path === "/v1/models" || method === "POST" && path === "/v1/chat/completions"
        idle(RESPONSE_IDLE_TIMEOUT)
        readBody = null
        reply.trace?.mark("http.body", { bytes: complete.length })
        void this.handler({ method, path, body: complete.toString("utf8") }, reply)
          .catch(error => reply.fail(error)).finally(finishRequest)
      } catch (error) {
        received = true
        readBody = pendingHead = null
        reply.trace?.fail("http.parse", error)
        void reply.json(400, { error: { message: error instanceof Error ? error.message : String(error), type: "invalid_request_error" } })
          .catch(() => reply.destroy()).finally(finishRequest)
      }
    })
  }
}
