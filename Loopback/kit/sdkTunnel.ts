import type { ByteStream } from "../core/stream"
import { localTunnel } from "./localTunnel"
import { loadSdk } from "./sdkRuntime"

export async function startSdk(host: string, port: number, preSharedKey: Uint8Array) {
  const { sdk, runtime } = loadSdk()
  let finish!: () => void
  const finished = new Promise<void>(resolve => { finish = resolve })
  // The SDK closes its outer stream on EOF, protocol failure and explicit
  // close. Forward this event without polling the device or losing writeOwned.
  const tunnel = await sdk.openTunnel({
    host, port, preSharedKey, limits: sdk.DEFAULT_LIMITS,
    signal: new AbortController().signal, timeoutMs: 20000,
    runtime: {
      ...runtime,
      async connect(options) {
        const raw = await runtime.connect(options)
        return {
          ...raw,
          async close() {
            try { await raw.close() } finally { finish() }
          },
        }
      },
    },
  })
  async function close() {
    try { await tunnel.close() } finally { finish() }
  }
  async function connect(port: number): Promise<ByteStream> {
    const attempt = new AbortController()
    const timer = setTimeout(() => attempt.abort(), 12000)
    try {
      const stream = await tunnel.connect({ port, signal: attempt.signal })
      return {
        read: max => stream.read(max),
        write: bytes => stream.write(bytes),
        close: async () => { await stream.close() },
      }
    } finally { clearTimeout(timer) }
  }
  const state = await tunnel.getState().catch(async error => { await close(); throw error })
  if (state.state !== "ready") {
    await close()
    throw new Error("rsd-sdk tunnel closed during setup")
  }
  // The public API does not identify which AES-GCM key size was negotiated.
  return localTunnel("sdk", {
    connect, close, finished, mtu: state.mtu,
    info: { serverAddress: state.serverAddress, serverRSDPort: state.rsdPort, tls: "TLSv1.2", cipher: "TLS-PSK · AES-GCM" },
  })
}
