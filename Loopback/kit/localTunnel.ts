import { utf8 } from "../core/bytes"
import { connectTCP } from "../core/tcp"
import { withTimeout, type ByteStream } from "../core/stream"
import { rsdHandshake } from "./rsd"
import type { Tunnel } from "./bridge"
import { channels } from "./wasm/channels"
import { checks } from "./wasm/checks"

export interface LocalLink {
  info: Tunnel["info"]
  mtu: number
  finished: Promise<void>
  connect(port: number): Promise<ByteStream>
  dialService?(name: string, port: number): Promise<ByteStream>
  close(): Promise<void>
}

// All in-process transports share the RSD parser, channel authentication,
// active-channel tracking, check-in and AFC tests.
export async function localTunnel(engine: "wasm" | "sdk" | "lockdown", link: LocalLink): Promise<Tunnel> {
  const services = new Map<string, number>()
  const bridge = channels(port => {
    const name = link.dialService ? [...services].find(([, servicePort]) => servicePort === port)?.[0] : undefined
    return name && link.dialService ? link.dialService(name, port) : link.connect(port)
  })
  void link.finished.then(bridge.close, bridge.close)
  function lookup(name: string) {
    const port = services.get(name)
    if (!port) throw new Error("RSD service unavailable")
    return port
  }
  let refreshing = false
  async function refreshServices() {
    if (refreshing) throw new Error("RSD refresh in progress")
    refreshing = true
    try {
      const stream = await link.connect(link.info.serverRSDPort)
      try {
        const result = await withTimeout(rsdHandshake(stream), 20000, "RSD handshake timeout")
        services.clear()
        for (const [name, port] of result.services) services.set(name, port)
      } finally { await stream.close() }
    } finally { refreshing = false }
  }
  try {
    await refreshServices()
    return {
      backend: "python", engine, id: crypto.randomUUID(), services, refreshServices,
      info: link.info, finished: link.finished, close: link.close,
      idleForMs: async () => bridge.idleForMs(),
      openChannel: async (name, plist = false) => bridge.open(lookup(name), plist),
      ...checks(link.mtu, services, async name => {
        // Exercise the same authenticated channel used by the binary SDK.
        const channel = await bridge.open(lookup(name), false)
        const stream = await connectTCP("127.0.0.1", channel.port)
        try {
          await stream.write(utf8(channel.token))
          return stream
        } catch (e) { await stream.close(); throw e }
      }),
    }
  } catch (e) { await link.close(); throw e }
}
