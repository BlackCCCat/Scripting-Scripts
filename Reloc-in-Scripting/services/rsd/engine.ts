import type { LoopbackEngine } from "../../types";
import type { LoopbackStatus } from "./client/loopback";

// Loopback routes both WASM and Python through the same channel protocol.
// Keep the portable SDK's backend untouched and read the engine separately.
export type ProviderStatus = LoopbackStatus & { engine?: LoopbackEngine };

export function engineTitle(state: Pick<ProviderStatus, "backend" | "engine">, native: string): string {
  if (state.engine === "wasm") return "WASM · smoltcp";
  if (state.engine === "python") return "Python · CDTunnel";
  if (state.engine === "native" || state.backend === "native") return native;
  // Older providers may not identify the implementation behind the channel.
  return state.backend === "python" ? "CDTunnel" : "—";
}

export function currentEngineTitle(state: ProviderStatus | null, labels: { native: string; disconnected: string }): string {
  if (!state) return "—";
  if (state.status !== "tunnel_open" || !state.ready) return labels.disconnected;
  return engineTitle(state, labels.native);
}

export function sameVerifiedTunnel(state: ProviderStatus, verified?: ProviderStatus): boolean {
  return !!verified && state.status === "tunnel_open" && state.ready === true &&
    state.sessionId === verified.sessionId && state.backend === verified.backend && state.engine === verified.engine;
}
