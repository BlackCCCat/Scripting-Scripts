import { createServer, type Socket } from "node:net"
import { equalBytes } from "../core/srp"
import { concat, fromUtf8, utf8 } from "../core/bytes"
import { rsdHandshake } from "./rsd"
import { BufferedReader, type ByteStream, withTimeout } from "../core/stream"
import { wrapSocket } from "../core/tcp"

const DIAGNOSTICS = "com.apple.mobile.diagnostics_relay.shim.remote"
export type TunnelInfo = { serverAddress: string; serverRSDPort: number; tls: string; cipher: string }
export type BatteryResult = { checkin: boolean; status: string; fields: number }
export type Sample = { bytes: number; connectMs: number; exchangeMs: number; services: number }
export type Tunnel = {
  backend: "python"
  services: Map<string, number>
  info: TunnelInfo
  id: string
  finished: Promise<void>
  openChannel(name: string, plistAuth?: boolean): Promise<{ port: number; token: string }>
  benchmark(): Promise<Sample>
  battery(): Promise<BatteryResult>
  close(): Promise<void>
}

async function readMessage<T>(reader: BufferedReader, timeout = 22000): Promise<T> {
  const bytes = await withTimeout(reader.readExact(4), timeout, "Local bridge read timed out")
  const size = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0)
  if (!size || size > 65536) throw new Error("本机会话返回无效消息长度")
  return JSON.parse(fromUtf8(await withTimeout(reader.readExact(size), 3000, "Local bridge read timed out"))) as T
}

export async function openTunnel(run: (port: number, token: string) => Promise<unknown>): Promise<Tunnel> {
  const token = crypto.randomUUID()
  const expected = utf8(token)
  const peers = new Set<Socket>()
  let services: Map<string, number> | undefined
  let measurement: { services?: number; error?: unknown } | undefined
  let control: ByteStream | undefined
  let resolveReady!: (value: { reader: BufferedReader; info: TunnelInfo }) => void
  let rejectReady!: (error: unknown) => void
  const ready = new Promise<{ reader: BufferedReader; info: TunnelInfo }>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  void ready.catch(() => undefined)

  async function accept(sock: Socket) {
    peers.add(sock)
    const stream = wrapSocket(sock)
    const reader = new BufferedReader(stream)
    let trusted = false
    try {
      if (!equalBytes(await withTimeout(reader.readExact(expected.length), 3000, "Local bridge read timed out"), expected)) return
      trusted = true
      const role = fromUtf8(await withTimeout(reader.readExact(1), 3000, "Local bridge read timed out"))
      if (role === "R" && !services) {
        services = (await withTimeout(rsdHandshake({ ...stream, read: () => reader.readSome() }),
          20000, "等待 RemoteXPC 服务列表超时")).services
      } else if (role === "B" && control && measurement) {
        const current = measurement
        try {
          const result = await withTimeout(rsdHandshake({ ...stream, read: () => reader.readSome() }),
            20000, "RSD benchmark timed out")
          current.services = result.services.size
          services?.clear()
          for (const [name, port] of result.services) services?.set(name, port)
        } catch (error) { current.error = error }
      } else if (role === "C" && services && !control) {
        const info = await readMessage<TunnelInfo>(reader)
        control = stream
        resolveReady({ reader, info })
        return
      } else throw new Error("本机会话连接顺序异常")
    } catch (error) {
      if (trusted) rejectReady(error)
    } finally {
      if (stream !== control) {
        await stream.close()
        peers.delete(sock)
      }
    }
  }

  const server = createServer(sock => { void accept(sock) })
  server.on("error", rejectReady)
  function cleanup() {
    for (const sock of peers) sock.destroy()
    if (server.listening) server.close()
  }

  let worker: Promise<void> | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen({ host: "127.0.0.1", port: 0 }, () => {
        server.removeListener("error", reject)
        resolve()
      })
    })
    const address = server.address()
    if (!address) throw new Error("本机监听未就绪")
    worker = run(address.port, token).then(() => undefined).finally(cleanup)
    worker.then(() => rejectReady(new Error("Python 已关闭隧道")), rejectReady)
    const { reader, info } = await withTimeout(ready, 65000, "等待隧道会话超时")
    if (!control || !services) throw new Error("会话未就绪")
    const channel: ByteStream = control
    const finished = worker
    // The control socket has one reply stream, shared by UI and ScriptSession.
    let queue = Promise.resolve()
    function request<T>(command: object, timeout: number) {
      const job = queue.then(() => exchange<T>(command, timeout))
      queue = job.then(() => undefined, () => undefined)
      return job
    }
    async function exchange<T>(command: object, timeout: number): Promise<T> {
      const body = utf8(JSON.stringify(command))
      const header = new Uint8Array(4)
      new DataView(header.buffer).setUint32(0, body.length)
      let reply: T & { error?: string }
      try {
        await channel.write(concat(header, body))
        reply = await readMessage(reader, timeout)
      } catch (error) {
        cleanup()
        throw error
      }
      if (reply.error) throw new Error(reply.error)
      return reply
    }

    return {
      backend: "python",
      async openChannel(name: string, plistAuth = false) {
        const port = services?.get(name)
        if (!port) throw new Error("当前设备未提供此 RSD 服务")
        return request<{ port: number; token: string }>({ op: "service", port, plistAuth }, 18000)
      },
      async benchmark() {
        if (measurement) throw new Error("RSD directory refresh already running")
        const current: { services?: number; error?: unknown } = {}
        measurement = current
        try {
          const result = await request<Omit<Sample, "services">>({ op: "benchmark" }, 40000)
          if (current.error) throw current.error
          if (!current.services || !Number.isSafeInteger(result.bytes) || result.bytes <= 0 ||
              !(result.exchangeMs > 0) || !(result.connectMs >= 0)) throw new Error("Incomplete RSD benchmark")
          return { ...result, services: current.services }
        } finally { measurement = undefined }
      },
      info, services, finished, id: crypto.randomUUID(),
      async battery() {
        const port = services?.get(DIAGNOSTICS)
        if (!port) throw new Error("设备服务表中没有 diagnostics_relay.shim.remote")
        const reply = await request<BatteryResult>({ op: "battery", port }, 22000)
        if (!reply.checkin || reply.status !== "Success" || !(reply.fields > 0)) throw new Error("电池验证响应无效")
        return reply
      },
      async close() {
        await channel.close()
        await finished
      },
    }
  } catch (error) {
    cleanup()
    // Python jobs share a serial queue; a queued job may outlive the UI deadline.
    // Its listener is already closed, so a late job cannot acquire a control connection.
    if (worker) await withTimeout(worker, 2000, "等待清理超时").catch(() => undefined)
    throw error
  }
}
