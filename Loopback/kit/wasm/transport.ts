import { stackBase64 } from "./stackBytes"
import { concat, fromBase64, fromUtf8, utf8 } from "../../core/bytes"
import { BufferedReader, withTimeout, type ByteStream } from "../../core/stream"
import { wrapSocket } from "../../core/tcp"

declare const require: (name: string) => typeof import("node:tls")
export type Stack = {
  memory: { buffer: ArrayBuffer }
  buffer(): number
  init(size: number, mtu: number, hi: number, lo: number): number
  open(port: number, local: number): number
  poll(now: number, size: number): number
  drain(): number
  saturated(): number
  state(id: number): number
  send(id: number, size: number): number
  recv(id: number, size: number): number
  close(id: number): void
  release(id: number): void
}
type Runtime = {
  Module: new (bytes: Uint8Array) => object
  Instance: new (module: object) => { exports: Stack }
}
const runtime = (globalThis as { WebAssembly?: Runtime }).WebAssembly
export function wasmMissing() {
  const missing: string[] = []
  if (!runtime?.Module || !runtime.Instance) missing.push("WebAssembly")
  try {
    if (typeof require("node:tls").connect !== "function") missing.push("node:tls")
  } catch { missing.push("node:tls") }
  return missing
}

// The app may omit standalone .wasm resources during sync. Decode only when
// selecting this transport, and keep TCP state isolated per tunnel.
let compiled: object | undefined
export function loadStack() {
  if (!runtime) throw new Error("WebAssembly unavailable")
  compiled ??= new runtime.Module(fromBase64(stackBase64))
  const ip = new runtime.Instance(compiled).exports
  if (!ip.memory || typeof ip.saturated !== "function" || typeof ip.init !== "function") {
    throw new Error("Incompatible embedded smoltcp module")
  }
  return ip
}

const cipher = "PSK-AES128-GCM-SHA256"
async function secure(host: string, port: number, key: Uint8Array) {
  if (key.length !== 32) throw new Error("Invalid CDTunnel PSK length")
  let usedPSK = false
  const socket = require("node:tls").connect({
    host, port, noDelay: true, minVersion: "TLSv1.2", maxVersion: "TLSv1.2", ciphers: cipher,
    pskCallback: () => {
      usedPSK = true
      return { identity: "", psk: key }
    },
    // Node also calls its hostname hook on certificate-free PSK sessions.
    checkServerIdentity: () => usedPSK ? undefined : new Error("Expected PSK authentication"),
  })
  try {
    await withTimeout(new Promise<void>((resolve, reject) => {
      socket.once("error", reject)
      socket.once("close", () => reject(new Error("TLS closed during handshake")))
      socket.once("secureConnect", resolve)
    }), 12000, "CDTunnel TLS timeout")
    const suite = socket.getCipher()
    if (!usedPSK || socket.getProtocol() !== "TLSv1.2" ||
        (suite?.name !== cipher && suite?.standardName !== "TLS_PSK_WITH_AES_128_GCM_SHA256")) {
      throw new Error("Expected TLS 1.2 PSK-AES128-GCM-SHA256")
    }
    return wrapSocket(socket)
  } catch (error) { socket.destroy(); throw error }
}

async function negotiate(link: ByteStream, reader: BufferedReader) {
  const magic = utf8("CDTunnel")
  const body = utf8(JSON.stringify({ type: "clientHandshakeRequest", mtu: 16000 }))
  await link.write(concat(magic, new Uint8Array([body.length >> 8, body.length]), body))
  const head = await reader.readExact(10)
  if (!magic.every((b, i) => b === head[i])) throw new Error("Invalid CDTunnel header")
  const reply = JSON.parse(fromUtf8(await reader.readExact(head[8] * 256 + head[9])))
  const { serverAddress, serverRSDPort, clientParameters } = reply
  const { address, mtu } = clientParameters ?? {}
  if (reply.type !== "serverHandshakeResponse" || !Number.isInteger(serverRSDPort) ||
      serverRSDPort < 1 || serverRSDPort > 65535 || !Number.isInteger(mtu) || mtu < 1280 || mtu > 16384 ||
      typeof address !== "string" || typeof serverAddress !== "string") throw new Error("Invalid CDTunnel parameters")
  return { serverAddress: String(serverAddress), serverRSDPort: Number(serverRSDPort), address: String(address), mtu: Number(mtu) }
}

export function attachIpv6(
  ip: Stack,
  link: ByteStream,
  reader: BufferedReader,
  params: { address: string; serverAddress: string; serverRSDPort: number; mtu: number; tls: string; cipher: string },
) {
  const offset = ip.buffer()
  // A socket allocation may grow memory and detach all existing JS views.
  const io = () => new Uint8Array(ip.memory.buffer, offset, 65536)
  const pair = utf8(params.address + " " + params.serverAddress)
  const seed = crypto.getRandomValues(new Uint32Array(3))
  io().set(pair)
  if (!ip.init(pair.length, params.mtu, seed[0], seed[1])) throw new Error("Invalid CDTunnel IPv6 endpoints")
  return {
    ...drive(ip, io, link, reader, params.mtu, seed[2]),
    mtu: params.mtu,
    info: { serverAddress: params.serverAddress, serverRSDPort: params.serverRSDPort, tls: params.tls, cipher: params.cipher },
  }
}

export async function transport(ip: Stack, host: string, port: number, key: Uint8Array) {
  const link = await secure(host, port, key)
  const reader = new BufferedReader(link)
  try {
    const { serverAddress, serverRSDPort, address, mtu } =
      await withTimeout(negotiate(link, reader), 10000, "CDTunnel negotiation timeout")
    return attachIpv6(ip, link, reader, { address, serverAddress, serverRSDPort, mtu, tls: "TLSv1.2", cipher })
  } catch (error) { await link.close(); throw error }
}

function drive(ip: Stack, io: () => Uint8Array, link: ByteStream, reader: BufferedReader, mtu: number, source: number) {
  const started = Date.now()
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let flushing: Promise<void> | undefined
  let dirty = false
  let done!: () => void
  let fail!: (reason: unknown) => void
  const finished = new Promise<void>((resolve, reject) => { done = resolve; fail = reject })
  void finished.catch(() => {})
  const waiters = new Set<() => void>()
  const retiring = new Map<number, number>()
  function wake() {
    for (const fn of waiters) fn()
    waiters.clear()
  }
  function changed() { return new Promise<void>(resolve => waiters.add(resolve)) }
  function stop(error?: unknown) {
    if (stopped) return
    stopped = true
    if (timer !== undefined) clearTimeout(timer)
    wake()
    void link.close()
    if (error) fail(error)
    else done()
  }
  // Serialize TLS output. Group complete IPv6 datagrams into bounded writes.
  async function flush() {
    try {
      while (!stopped) {
        const n = ip.drain()
        if (!n) break
        await link.write(io().slice(0, n))
      }
    } catch (e) { stop(e) }
  }
  function poll(packet?: Uint8Array) {
    if (stopped) return
    if (timer !== undefined) clearTimeout(timer)
    if (packet) io().set(packet)
    const now = Date.now() - started
    const delay = ip.poll(now, packet?.length ?? 0)
    if (delay < 0) { stop(new Error("CDTunnel output queue full")); return }
    for (const [id, deadline] of retiring) {
      if (now >= deadline || ip.state(id) === -1) {
        ip.release(id)
        retiring.delete(id)
      }
    }
    if (packet) wake()
    if (flushing) dirty = true
    else {
      dirty = false
      flushing = flush().then(() => {
        flushing = undefined
        if (dirty && !stopped) poll()
      })
    }
    timer = setTimeout(() => poll(), Math.max(2, Math.min(delay, retiring.size ? 200 : 60000)))
  }
  async function receive() {
    while (!stopped) {
      const head = await reader.readExact(40)
      const n = head[4] * 256 + head[5]
      if ((head[0] >> 4) !== 6 || n + 40 > mtu) throw new Error("Invalid CDTunnel packet")
      const payload = await reader.readExact(n)
      // Do not consume more input when TLS is applying backpressure.
      while (!stopped && ip.saturated() && flushing) await flushing
      poll(concat(head, payload))
    }
  }
  void receive().catch(stop)

  async function connect(port: number): Promise<ByteStream> {
    if (stopped) throw new Error("CDTunnel closed")
    const id = ip.open(port, 49152 + (++source & 16383))
    if (id < 0) throw new Error("CDTunnel socket limit")
    let closed = false
    const close = async () => {
      if (closed || stopped) return
      closed = true
      ip.close(id)
      retiring.set(id, Date.now() - started + 2000)
      poll()
      wake()
    }
    async function establish() {
      poll()
      while (!closed && !stopped && ip.state(id) === 0) await changed()
      if (closed || stopped || ip.state(id) < 0) throw new Error("CDTunnel TCP connection refused")
    }
    try { await withTimeout(establish(), 12000, "CDTunnel TCP timeout") }
    catch (e) { await close(); throw e }
    return {
      close,
      async read(max) {
        while (!closed && !stopped) {
          const n = ip.recv(id, Math.min(65536, max))
          if (n < 0) return null
          if (n) {
            const bytes = io().slice(0, n)
            poll()
            return bytes
          }
          await changed()
        }
        return null
      },
      async write(bytes) {
        let sent = 0
        while (sent < bytes.length) {
          if (closed || stopped) throw new Error("CDTunnel TCP closed")
          const part = bytes.subarray(sent, sent + 65536)
          io().set(part)
          const n = ip.send(id, part.length)
          if (n < 0) throw new Error("CDTunnel TCP send failed")
          if (n === 0) await changed()
          else { sent += n; poll() }
        }
      },
    }
  }
  return { connect, finished, close: async () => stop() }
}
