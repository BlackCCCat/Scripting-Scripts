// Portable subset used by clients that need plist services, AFC or RemoteXPC.
// Each attachment owns only its own streams. Never release the shared tunnel here.
import { attachLoopbackTunnel, LOOPBACK_SCRIPT, type LoopbackConnection, type LoopbackTunnel } from "./loopback"
import { uploadClient, type ServiceIO, type UploadClient } from "./afc"

export type { UploadClient }
export type Attachment = { backend?: "python" | "native"; sessionId?: string; ready?: boolean; plistChannel?: boolean }
export type ServiceStream = Pick<VPNRSDConnection, "read" | "write" | "readData" | "writeData" | "close">
export type PlistCodec = {
  build(value: unknown, options: { format: "binary" }): string | Uint8Array
  parse(bytes: Uint8Array): unknown
}
interface PlistConnection extends Pick<DeviceServices.Connection, "readPlist" | "writePlist" | "close"> {
  checkin?: DeviceServices.Connection["checkin"]
  openAFC(options?: DeviceServices.MessageOptions): Promise<UploadClient>
}
export interface ServiceSession {
  openService(options: { serviceName: string; timeout?: number; maximumFrameBytes?: number }): Promise<{ connection: PlistConnection }>
  close(): Promise<void>
}
export interface DeviceTunnel {
  backend: "native" | "python"
  connect(options: { serviceName: string; timeout?: number }): Promise<ServiceStream>
  openSession(codec: PlistCodec): Promise<ServiceSession>
  close(): Promise<void>
}

function dataStream(raw: LoopbackConnection): ServiceStream {
  const writeData = async (value: Data) => {
    const bytes = value.toUint8Array()
    if (!bytes) throw new Error("RSD_DATA_ENCODING")
    await raw.write(bytes)
  }
  return {
    read: raw.read,
    close: raw.close,
    writeData,
    write(value) {
      if (value instanceof Uint8Array) return raw.write(value)
      if (value instanceof ArrayBuffer) return raw.write(new Uint8Array(value))
      return writeData(value)
    },
    async readData(maximum) {
      const bytes = await raw.read(maximum)
      if (!bytes) return null
      const data = Data.fromUint8Array(bytes)
      if (!data) throw new Error("RSD_DATA_DECODING")
      return data
    },
  }
}

function serviceIO(raw: LoopbackConnection): ServiceIO {
  return {
    close: raw.close,
    write: raw.write,
    async readExact(size) {
      const result = new Uint8Array(size)
      let offset = 0
      while (offset < size) {
        const bytes = await raw.read(Math.min(16384, size - offset))
        if (!bytes?.length) throw new Error("RSD_UNEXPECTED_EOF")
        result.set(bytes, offset)
        offset += bytes.length
      }
      return result
    },
    async timed(job, timeout) {
      let timer: number | undefined
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error("RSD_SERVICE_TIMEOUT"))
          void raw.close().catch(() => {})
        }, timeout)
      })
      try { return await Promise.race([job(), deadline]) }
      finally { if (timer !== undefined) clearTimeout(timer) }
    },
  }
}

function portableConnection(io: ServiceIO, codec: PlistCodec, maximum: number): PlistConnection {
  let transferred = false
  return {
    close: io.close,
    async openAFC(options) {
      if (transferred) throw new Error("RSD_AFC_ALREADY_OPEN")
      transferred = true
      return uploadClient(io, options?.timeout ?? 30000)
    },
    async writePlist(value, options) {
      if (transferred) throw new Error("RSD_AFC_ALREADY_OPEN")
      return io.timed(async () => {
        const encoded = codec.build(value, { format: "binary" })
        const bytes = typeof encoded === "string" ? new TextEncoder().encode(encoded) : encoded
        if (!bytes.length || bytes.length > maximum) throw new Error("RSD_INVALID_PLIST_LENGTH")
        const frame = new Uint8Array(4 + bytes.length)
        new DataView(frame.buffer).setUint32(0, bytes.length)
        frame.set(bytes, 4)
        await io.write(frame)
      }, options?.timeout ?? 30000)
    },
    async readPlist(options) {
      if (transferred) throw new Error("RSD_AFC_ALREADY_OPEN")
      return io.timed(async () => {
        const size = new DataView((await io.readExact(4)).buffer).getUint32(0)
        if (!size || size > maximum) throw new Error("RSD_INVALID_PLIST_LENGTH")
        return codec.parse(await io.readExact(size)) as DeviceServices.PlistValue | null
      }, options?.timeout ?? 30000)
    },
  }
}

async function checkin(connection: PlistConnection, remaining: () => number) {
  if (typeof connection.checkin === "function") return connection.checkin({ timeout: remaining() })
  await connection.writePlist({ Request: "RSDCheckin", Label: "Scripting", ProtocolVersion: "2" }, { timeout: remaining() })
  for (const request of ["RSDCheckin", "StartService"]) {
    const message = await connection.readPlist({ timeout: remaining() })
    if (!message || typeof message !== "object" || !("Request" in message) ||
        message.Request !== request || message.Error || message.EnableServiceSSL)
      throw new Error("RSD_CHECKIN_FAILED")
  }
}

// A real DeviceServices TCP connection can use the host AFC implementation
// (including ZIP conversion). Its first plist is consumed only by Loopback.
async function localConnection(sessionId: string, serviceName: string, maximumFrameBytes: number, remaining: () => number) {
  const reply = await ScriptSession.call<{ status: string; sessionId?: string; auth?: string; port?: number; token?: string; message?: string }>({
    name: LOOPBACK_SCRIPT, message: { command: "openServiceChannel", sessionId, serviceName, auth: "plist" }, timeout: remaining(),
  })
  const { port, token } = reply
  if (reply.status !== "service_channel" || reply.auth !== "plist" || reply.sessionId !== sessionId ||
      !port || !Number.isInteger(port) || port < 1 || port > 65535 || !token || !/^[0-9a-f]{64}$/.test(token))
    throw new Error(reply.message || "RSD_INVALID_CHANNEL")
  const connection = await DeviceServices.connect({ host: "127.0.0.1", port, maximumFrameBytes, timeout: remaining() })
  try {
    await connection.writePlist({ LoopbackToken: new TextEncoder().encode(token) }, { format: "binary", timeout: remaining() })
    return connection
  } catch (error) {
    await connection.close().catch(() => {})
    throw error
  }
}

function pythonSession(tunnel: LoopbackTunnel, sessionId: string, useLocal: boolean, codec: PlistCodec): ServiceSession {
  const children = new Set<PlistConnection>()
  let closed = false
  return {
    async openService({ serviceName, timeout = 30000, maximumFrameBytes = 1048576 }) {
      const deadline = Date.now() + timeout
      const remaining = () => {
        if (closed) throw new Error("RSD_SESSION_CLOSED")
        const ms = deadline - Date.now()
        if (ms <= 0) throw new Error("RSD_SERVICE_TIMEOUT")
        return ms
      }
      const connection = useLocal
        ? await localConnection(sessionId, serviceName, maximumFrameBytes, remaining)
        : portableConnection(serviceIO(await tunnel.connect({ serviceName, timeout: remaining() })), codec, maximumFrameBytes)
      children.add(connection)
      try {
        await checkin(connection, remaining)
        if (closed) throw new Error("RSD_SESSION_CLOSED")
        return { connection }
      } catch (error) {
        children.delete(connection)
        await connection.close().catch(() => {})
        throw error
      }
    },
    async close() {
      closed = true
      await Promise.allSettled([...children].map(c => c.close()))
      children.clear()
    },
  }
}

export async function attachDeviceTunnel(state?: Attachment | null): Promise<DeviceTunnel | null> {
  if (state?.backend !== "python") {
    const legacy = typeof VPN === "undefined" ? undefined : VPN.localDevVPN
    const native = typeof legacy?.attachRSDTunnel === "function" ? await legacy.attachRSDTunnel()
      : typeof DeviceServices !== "undefined" ? await DeviceServices.attachRSDTunnel?.() : null
    if (!native) return null
    return {
      backend: "native", close: () => native.close(),
      connect: options => native.connect(options),
      openSession: () => DeviceServices.openRSDSession(native),
    }
  }
  const { sessionId, ready } = state
  if (!sessionId || !ready) return null
  const tunnel = await attachLoopbackTunnel({ status: "tunnel_open", backend: "python", ready, sessionId })
  if (!tunnel) return null
  const local = !!state.plistChannel && typeof DeviceServices !== "undefined" && typeof DeviceServices.connect === "function"
  const sessions = new Set<ServiceSession>()
  let closed = false
  return {
    backend: "python",
    async connect(options) { return dataStream(await tunnel.connect(options)) },
    async openSession(codec) {
      if (closed) throw new Error("RSD_TUNNEL_CLOSED")
      const session = pythonSession(tunnel, sessionId, local, codec)
      sessions.add(session)
      return { openService: session.openService, close: () => { sessions.delete(session); return session.close() } }
    },
    async close() {
      closed = true
      await Promise.allSettled([...sessions].map(session => session.close()))
      sessions.clear()
      await tunnel.close()
    },
  }
}
