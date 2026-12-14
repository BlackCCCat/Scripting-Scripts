// Optional CommonJS package. Scripting stores npm packages on each device,
// outside the script directory. Missing dependencies must not break startup.
declare const require: (name: string) => unknown

type Stream = {
  read(maximum?: number): Promise<Uint8Array | null>
  write(bytes: Uint8Array): Promise<void>
  close(): void | Promise<void>
}
type Runtime = {
  connect(options: { host: string; port: number; signal: AbortSignal; maxBufferedBytes: number }): Promise<Stream>
}
type Sdk = {
  DEFAULT_LIMITS: object
  openTunnel(options: {
    host: string; port: number; preSharedKey: Uint8Array; runtime: Runtime
    signal: AbortSignal; timeoutMs: number; limits: object
  }): Promise<{
    getState(): Promise<{ state: string; serverAddress: string; rsdPort: number; mtu: number }>
    connect(options: { port: number; signal: AbortSignal }): Promise<Stream>
    close(): void | Promise<void>
  }>
}

let loaded: { sdk: Sdk; runtime: Runtime } | undefined
let missing = ""

export function probeSdk(recheck = false): string[] {
  if (recheck) missing = ""
  if (loaded) return []
  if (missing) return [missing]
  try {
    const sdk = require("rsd-sdk") as Sdk
    const adapter = require("rsd-sdk/scripting") as { createScriptingRuntime(): Runtime }
    if (!sdk.DEFAULT_LIMITS || typeof sdk.openTunnel !== "function" || typeof adapter.createScriptingRuntime !== "function") {
      missing = "rsd-sdk"
    } else if (typeof AbortController !== "function") {
      missing = "rsd-sdk/scripting"
    } else {
      try { loaded = { sdk, runtime: adapter.createScriptingRuntime() } }
      catch { missing = "rsd-sdk/scripting" }
    }
  } catch { missing = "rsd-sdk" }
  return missing ? [missing] : []
}

// A missing package is recoverable. Status checks only probe the runtime;
// installation is deferred until this method is actually selected.
export function sdkMissing(): string[] {
  const issues = probeSdk()
  if (issues[0] === "rsd-sdk" && typeof Shell !== "undefined" && typeof Shell.run === "function") return []
  return issues
}

export function loadSdk() {
  if (probeSdk().length || !loaded) throw new Error("rsd-sdk unavailable")
  return loaded
}
