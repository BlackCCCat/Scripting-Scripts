import { localTunnel } from "../localTunnel"
import { transport, type Stack } from "./transport"

export async function startWasm(stack: Stack, host: string, port: number, key: Uint8Array) {
  return localTunnel("wasm", await transport(stack, host, port, key))
}
