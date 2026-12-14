import { tx } from "../core/i18n";
import { vpnSupport } from "./apiSupport";
import { sdkMissing } from "./sdkRuntime";
import { wasmMissing } from "./wasm/transport";

export type Backend = "native" | "python" | "wasm" | "sdk";
export type Mode = Backend | "auto";
const MODE = "loopback.rsd.mode";
const unavailable = new Set<Backend>();
type Measured = Exclude<Backend, "native">;

function speedKey(engine: Measured) {
  return "loopback.rsd.upload.v1." + Device.appVersion + "." + engine;
}

export function saveSpeed(engine: Measured, bytes: number, seconds: number) {
  if (bytes !== 32 * 1024 * 1024 || !Number.isFinite(seconds) || seconds <= 0) return;
  try { Storage.set(speedKey(engine), 32 / seconds); } catch { /* Keep the completed test. */ }
}

export function speed(engine: Measured) {
  const n = Storage.get<number>(speedKey(engine));
  return n && Number.isFinite(n) && n > 0 ? n : 0;
}

function normalizeMode(value: unknown): Mode {
  return value === "native" || value === "python" || value === "wasm" || value === "sdk" ? value : "auto";
}

export function mode(): Mode {
  return normalizeMode(Storage.get<string>(MODE));
}

export function setMode(value: string) {
  unavailable.clear();
  Storage.set(MODE, normalizeMode(value));
}

// Do not switch a live tunnel. Failed engines are skipped until the next
// launch or an explicit mode change. Only compare like-for-like full runs.
export function skipEngine(engine: Backend) { unavailable.add(engine); }

function automaticOrder(): Backend[] {
  const order: Measured[] = ["wasm", "python", "sdk"];
  const ranked = order.map(engine => ({ engine, score: speed(engine) }));
  ranked.sort((a, b) => b.score - a.score);
  const all: Backend[] = [...ranked.map(item => item.engine), "native"];
  return all.filter(engine => !missingBackend(engine).length);
}

export function selectedBackend(): Backend {
  return candidates()[0];
}

export function candidates(preferred?: Backend): Backend[] {
  const requested = preferred ?? mode();
  if (requested !== "auto") return [requested];
  const available = automaticOrder();
  const ready = available.filter(engine => !unavailable.has(engine));
  return ready.length ? ready : available.length ? available : ["python"];
}

export function missingBackend(backend = selectedBackend()): string[] {
  if (backend === "native") return vpnSupport().missing;
  if (backend === "wasm") return wasmMissing();
  if (backend === "sdk") return sdkMissing();
  return typeof Python !== "undefined" && typeof Python.runFile === "function" ? [] : ["Python.runFile"];
}

export function backendTitle(backend: Backend) {
  if (backend === "wasm") return "WASM · smoltcp";
  if (backend === "sdk") return "rsd-sdk · TypeScript";
  return backend === "python" ? "Python · CDTunnel" : tx("原生 RSD", "Native RSD");
}

export function canManageVPN() {
  return typeof VPN !== "undefined" && typeof VPN?.getState === "function" &&
    typeof VPN.start === "function" && typeof VPN.localDevVPN?.getState === "function" &&
    typeof VPN.localDevVPN.setEnabled === "function";
}
