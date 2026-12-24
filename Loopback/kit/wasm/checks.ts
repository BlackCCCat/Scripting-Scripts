import { concat, fromUtf8, utf8 } from "../../core/bytes"
import { BufferedReader, type ByteStream, withTimeout } from "../../core/stream"
import { encodeXmlPlist, decodePlist, isPlistDict, type PlistDict } from "../plist"
import { AFC, type Sample, type UploadSample } from "../bridge"

const diagnostics = "com.apple.mobile.diagnostics_relay.shim.remote"
const MiB = 1024 * 1024
function framed(obj: PlistDict) {
  const payload = encodeXmlPlist(obj)
  const head = new Uint8Array(4)
  new DataView(head.buffer).setUint32(0, payload.length)
  return concat(head, payload)
}
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)
type Connection = { reader: BufferedReader; stream: ByteStream; sample: Sample; reply(): Promise<PlistDict> }

export function checks(mtu: number, services: Map<string, number>, dial: (name: string) => Promise<ByteStream>) {
  async function checked<T>(service: string, job: (c: Connection) => Promise<T>) {
    const start = Date.now()
    const stream = await dial(service)
    const at = Date.now()
    const reader = new BufferedReader(stream)
    let bytes = 0
    async function reply() {
      const n = view(await reader.readExact(4)).getUint32(0)
      if (!n || n > 4 * MiB) throw new Error("Invalid check-in frame")
      const msg = decodePlist(await reader.readExact(n))
      if (!isPlistDict(msg) || msg.Error || msg.EnableServiceSSL) throw new Error("RSD service rejected check-in")
      bytes += n + 4
      return msg
    }
    async function handshake() {
      await stream.write(framed({ Request: "RSDCheckin", Label: "Loopback", ProtocolVersion: "2" }))
      for (const name of ["RSDCheckin", "StartService"]) {
        if ((await reply()).Request !== name) throw new Error("Unexpected check-in reply")
      }
    }
    try {
      await withTimeout(handshake(), 12000, "RSDCheckin timeout")
      const sample = { service, bytes, connectMs: at - start, exchangeMs: Date.now() - at }
      return await job({ sample, reader, stream, reply })
    } finally { await stream.close() }
  }

  async function uploadTest(progress: (sample: UploadSample) => void) {
    let path = "PublicStaging/Loopback-" + crypto.randomUUID().replace(/-/g, "") + ".tmp"
    let pending = false
    const sample: UploadSample = { mtu, total: 32 * MiB, sent: 0, peak: 0, seconds: 0, done: false }
    const name = () => utf8(path + "\0")
    try {
      await checked(AFC, async conn => {
        const request = afc(conn)
        const mode = new Uint8Array(8)
        mode[0] = 3
        const block = new Uint8Array(MiB)
        for (let i = 0; i < 256; i++) block[i] = i
        for (let size = 256; size < block.length; size *= 2) block.copyWithin(size, 0, size)
        pending = true
        let handle: Uint8Array
        try { handle = await request(13, concat(mode, name())) }
        catch (e) {
          if (!(e instanceof Error && e.message === "AFC_8")) throw e
          path = path.split("/")[1]
          handle = await request(13, concat(mode, name()))
        }
        const start = Date.now()
        let previous = start
        while (sample.sent < sample.total) {
          if (Date.now() - start > 100000) throw new Error("AFC upload timeout")
          await request(16, handle, block)
          const now = Date.now()
          sample.sent += MiB
          sample.seconds = (now - start) / 1000
          sample.peak = Math.max(sample.peak, 1000 / Math.max(1, now - previous))
          previous = now
          progress({ ...sample })
        }
        await request(20, handle)
        await request(8, name())
        pending = false
      })
    } catch (e) {
      sample.failure = e instanceof Error ? e.message : String(e)
      if (pending) {
        try { await checked(AFC, conn => afc(conn)(8, name())) }
        catch (err) { if (!(err instanceof Error && err.message === "AFC_8")) sample.remaining = path }
      }
    }
    return { ...sample, done: true }
  }
  return {
    uploadTest,
    benchmark: () => checked(services.has(AFC) ? AFC : diagnostics, async c => c.sample),
    battery: () => checked(diagnostics, async ({ stream, reply }) => {
      await stream.write(framed({ Request: "IORegistry", EntryClass: "IOPMPowerSource" }))
      const result = await withTimeout(reply(), 12000, "Diagnostics timeout")
      const registry = isPlistDict(result.Diagnostics) && result.Diagnostics.IORegistry
      const fields = isPlistDict(registry) ? Object.keys(registry).length : 0
      if (result.Status !== "Success" || !fields) throw new Error("Invalid battery response")
      return { checkin: true, status: "Success", fields }
    }),
  }
}

// Same 1 MiB acknowledged writes as the Python upload test. Keep the opaque
// 64-bit file handle intact, even on hosts with 32-bit numeric plist fields.
function afc({ reader, stream }: Connection) {
  let sequence = 0
  async function exchange(op: number, args: Uint8Array, body?: Uint8Array) {
    const header = concat(utf8("CFA6LPAA"), new Uint8Array(32), args)
    const h = view(header)
    h.setUint32(8, header.length + (body?.length ?? 0), true)
    h.setUint32(16, header.length, true)
    h.setUint32(24, ++sequence, true)
    h.setUint32(32, op, true)
    await stream.write(header)
    if (body) await stream.write(body)
    const bytes = await reader.readExact(48)
    const r = view(bytes)
    const split = r.getUint32(16, true)
    if (fromUtf8(bytes.subarray(0, 8)) !== "CFA6LPAA" || r.getUint32(8, true) !== 48 ||
        split < 40 || split > 48 || r.getUint32(24, true) !== sequence ||
        [12, 20, 28, 36].some(i => r.getUint32(i, true))) throw new Error("Invalid AFC header")
    const kind = r.getUint32(32, true)
    if (kind === 1 && r.getBigUint64(40, true)) throw new Error("AFC_" + r.getBigUint64(40, true))
    if (kind !== (op === 13 ? 14 : 1)) throw new Error("Unexpected AFC reply")
    return bytes.slice(40)
  }
  return (op: number, args: Uint8Array, body?: Uint8Array) =>
    withTimeout(exchange(op, args, body), 15000, "AFC timeout")
}
