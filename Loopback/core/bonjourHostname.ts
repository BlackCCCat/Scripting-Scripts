import { createServer, type Server } from "node:net"
import { debugLog } from "./debug"
import { bonjourCapabilities } from "./pairingDiagnostics"

const type = "_scripting._tcp"
const normalize = (value: string) => value.toLowerCase().replace(/\.$/, "")

type LookupResult = "local" | "localhost" | "other" | "unavailable" | "denied" |
  "timeout" | "failed" | "cancelled"
type Lookup = { result: LookupResult; hostname?: string }

// Only a successful pairing lookup keeps the registration until the caller
// aborts its signal. Preflight always releases it immediately.
export function resolveLocalHostname(signal: AbortSignal, phase: "preflight" | "pairing"): Promise<Lookup> {
  const log = (message: string) => debugLog("pairsetup", "Bonjour " + phase, message)
  return new Promise(resolve => {
    let server: Server | undefined
    let publication: BonjourPublication | undefined
    let browser: BonjourBrowser | undefined
    let stage = "capability"
    let done = false
    const cancel = () => finish("cancelled")
    const deadline = setTimeout(() => finish("timeout"), 15000)

    function stop(action: () => void) {
      try { action() } catch { log("cleanupError=true") }
    }

    function release() {
      signal.removeEventListener("abort", release)
      stop(() => {
        if (!publication) return
        publication.stop()
        if (phase === "pairing") log("registration=stopped")
      })
      stop(() => { if (server?.listening) server.close() })
    }

    function finish(result: LookupResult, hostname?: string) {
      if (done) return
      done = true
      clearTimeout(deadline)
      signal.removeEventListener("abort", cancel)
      stop(() => browser?.stop())
      browser = undefined
      // The advertised host may be scoped to the lifetime of this registration.
      // Keep only the local-only listener and its registration while awaiting the device.
      if (phase === "pairing" && result === "local" && !signal.aborted) {
        signal.addEventListener("abort", release)
        log("registration=retained")
      } else {
        release()
      }
      log(`stage=${stage} result=${result}`)
      resolve({result, hostname})
    }

    // Native messages may contain hostnames, addresses and instance names.
    function fail(error: unknown) {
      if (done) return
      const code = (error as {code?: unknown} | null)?.code
      switch (code) {
        case "ERR_PRO_REQUIRED":
        case "SCRIPT_API_ACCESS_DENIED":
        case "EACCES":
        case "EPERM":
          log(`code=${code}`)
          return finish("denied")
        case "ETIMEDOUT":
          return finish("timeout")
        default:
          finish("failed")
      }
    }

    async function start() {
      log(bonjourCapabilities())
      if (typeof Bonjour === "undefined" || !Bonjour) return finish("unavailable")
      const declared = Bonjour.supportedServiceTypes?.some(value => normalize(value) === type)
      const browse = typeof Bonjour.browse === "function"
      const resolveAPI = typeof Bonjour.resolve === "function"
      log(`testTypeDeclared=${declared ?? "unknown"} browseAPI=${browse} resolveAPI=${resolveAPI}`)
      if (typeof Bonjour.publish !== "function" || !browse || !resolveAPI || !declared) {
        return finish("unavailable")
      }
      stage = "listen"
      // Reserve an ephemeral port only on this device. Never exchange application data.
      const listener = createServer(socket => {
        socket.on("error", () => {})
        socket.destroy()
      })
      server = listener
      listener.on("error", fail)
      await new Promise<void>(ready => {
        listener.listen(0, "127.0.0.1", () => {
          if (done) stop(() => listener.close())
          ready()
        })
      })
      if (done) return
      const port = listener.address()?.port
      if (!port) return finish("failed")
      stage = "publish"
      const name = "Loopback-" + crypto.randomUUID()
      const registered = await Bonjour.publish({ name, type, port, includePeerToPeer: true })
      if (done) return stop(() => registered.stop())
      publication = registered
      log("publishSuccess=true")
      stage = "browse"
      const discovery = Bonjour.browse({
        type, includePeerToPeer: true, onError: fail,
        onFound(service) {
          if (done || stage !== "browse" || service.name !== name ||
              normalize(service.type) !== type || normalize(service.domain) !== "local") return
          stage = "resolve"
          log("selfDiscovered=true")
          void inspect(service, port).catch(fail)
        },
      })
      if (done) stop(() => discovery.stop())
      else browser = discovery
    }

    async function inspect(service: BonjourService, port: number) {
      const found = await Bonjour.resolve(service, { timeout: 4000, includePeerToPeer: true })
      if (done) return
      if (found.port !== port || found.name !== service.name) {
        log("sameEndpoint=false")
        return finish("failed")
      }
      const host = normalize(found.hostname)
      const dots = host.split(".").length - 1
      const local = host.endsWith(".local")
      const valid = host !== "localhost.local" && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.local$/.test(host)
      const localhost = host === "localhost"
      log(`resolveSuccess=true length=${host.length} dots=${dots} local=${local} valid=${valid} isLocalhost=${localhost}`)
      const addresses = found.addresses ?? []
      const v4 = addresses.some(item => item.family === "IPv4")
      const v6 = addresses.some(item => item.family === "IPv6")
      const loopback = addresses.some(item => item.address === "::1" || item.address.startsWith("127."))
      log(`addresses=${addresses.length} ipv4=${v4} ipv6=${v6} loopback=${loopback}`)
      if (valid) finish("local", host)
      else finish(localhost ? "localhost" : "other")
    }

    if (signal.aborted) return cancel()
    signal.addEventListener("abort", cancel)
    void start().catch(fail)
  })
}
