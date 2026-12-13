import { tx } from "../core/i18n";
import { vpnSupport } from "./apiSupport";
import { wasmMissing } from "./wasm/transport";

export type Backend = "native" | "python" | "wasm";
export type Mode = Backend | "auto";
const MODE = "loopback.rsd.mode";
const unavailable = new Set<Backend>();
type Measured = "wasm" | "python";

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
  return value === "native" || value === "python" || value === "wasm" ? value : "auto";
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
  const order: Backend[] = speed("python") > speed("wasm") ? ["python", "wasm"] : ["wasm", "python"];
  order.push("native");
  return order.filter(engine => !missingBackend(engine).length);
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
  return typeof Python !== "undefined" && typeof Python.runFile === "function" ? [] : ["Python.runFile"];
}

export function backendTitle(backend: Backend) {
  if (backend === "wasm") return "WASM · smoltcp";
  return backend === "python" ? "Python · CDTunnel" : tx("原生 RSD", "Native RSD");
}

export function canManageVPN() {
  return typeof VPN !== "undefined" && typeof VPN?.getState === "function" &&
    typeof VPN.start === "function" && typeof VPN.localDevVPN?.getState === "function" &&
    typeof VPN.localDevVPN.setEnabled === "function";
}
