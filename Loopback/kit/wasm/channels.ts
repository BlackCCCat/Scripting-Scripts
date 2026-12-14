import { createServer, type Socket } from "node:net"
import { toHex, utf8 } from "../../core/bytes"
import { equalBytes } from "../../core/srp"
import { BufferedReader, type ByteStream, withTimeout } from "../../core/stream"
import { wrapSocket } from "../../core/tcp"
import { decodePlist, isPlistDict } from "../plist"

async function authenticate(reader: BufferedReader, expected: Uint8Array, plist: boolean) {
  if (!plist) return equalBytes(await reader.readExact(expected.length), expected)
  const header = await reader.readExact(4)
  const n = new DataView(header.buffer, header.byteOffset).getUint32(0)
  if (!n || n > 4096) return false
  const obj = decodePlist(await reader.readExact(n))
  return isPlistDict(obj) && obj.LoopbackToken instanceof Uint8Array && equalBytes(obj.LoopbackToken, expected)
}

async function pump(reader: BufferedReader, writer: ByteStream) {
  for (;;) {
    const part = await reader.readSome()
    if (!part) return
    await writer.write(part)
  }
}

// Keep the original Loopback SDK's one-use binary/plist protocol. No PSK or
// pairing data crosses the local socket. The next frame may follow the token.
export function channels(dial: (port: number) => Promise<ByteStream>) {
  const active = new Set<() => void>()
  let lastClose = 0
  let closed = false
  async function open(port: number, plist: boolean) {
    if (closed || active.size >= 4) throw new Error("CDTunnel channel unavailable")
    const token = toHex(crypto.getRandomValues(new Uint8Array(32)))
    const peers = new Set<Socket>()
    let remote: ByteStream | undefined
    let claimed = false
    let expired = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const server = createServer(socket => { void accept(socket) })
    function dispose() {
      expired = true
      if (timer !== undefined) clearTimeout(timer)
      if (server.listening) server.close()
      for (const peer of peers) peer.destroy()
      void remote?.close()
      if (active.delete(dispose)) lastClose = Date.now()
    }
    async function accept(socket: Socket) {
      if (expired || claimed || peers.size >= 4) { socket.destroy(); return }
      peers.add(socket)
      const local = wrapSocket(socket)
      const reader = new BufferedReader(local)
      let owner = false
      try {
        const ok = await withTimeout(authenticate(reader, utf8(token), plist), 4000, "Channel authentication timeout")
        if (!ok || expired || claimed || !remote) return
        claimed = owner = true
        if (timer !== undefined) clearTimeout(timer)
        server.close()
        for (const peer of peers) if (peer !== socket) peer.destroy()
        await Promise.race([pump(reader, remote), pump(new BufferedReader(remote), local)])
      } catch {
        // Disconnects and invalid first frames affect only this channel.
      } finally {
        peers.delete(socket)
        await local.close()
        if (owner) dispose()
      }
    }
    active.add(dispose)
    try {
      remote = await dial(port)
      if (expired) throw new Error("CDTunnel ended")
      await withTimeout(new Promise<void>((resolve, reject) => {
        server.on("error", error => { reject(error); dispose() })
        server.listen({ host: "127.0.0.1", port: 0 }, () => {
          if (expired) { dispose(); reject(new Error("Channel closed")) }
          else resolve()
        })
      }), 3000, "Channel listen timeout")
      const addr = server.address()
      if (!addr || expired) throw new Error("Channel unavailable")
      timer = setTimeout(dispose, 20000)
      return { port: addr.port, token }
    } catch (e) { dispose(); throw e }
  }
  return {
    open,
    idleForMs: () => active.size ? null : Math.max(0, Date.now() - lastClose),
    close() { closed = true; for (const release of active) release() },
  }
}
