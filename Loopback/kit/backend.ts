import { tx } from "../core/i18n";
import { vpnSupport } from "./apiSupport";

export type Backend = "native" | "python";
export type Mode = Backend | "auto";
const MODE = "loopback.rsd.mode";
let incompleteNative = false;

export function mode(): Mode {
  const value = Storage.get<string>(MODE);
  return value === "native" || value === "python" ? value : "auto";
}

export function setMode(value: Mode) {
  Storage.set(MODE, value);
}

export function markIncompleteNative() {
  incompleteNative = true;
}

export function selectedBackend(): Backend {
  const requested = mode();
  if (requested !== "auto") return requested;
  return vpnSupport().supported && !incompleteNative ? "native" : "python";
}

export function missingBackend(backend = selectedBackend()): string[] {
  if (backend === "native") return vpnSupport().missing;
  return typeof Python !== "undefined" && typeof Python.runFile === "function" ? [] : ["Python.runFile"];
}

export function backendTitle(backend: Backend) {
  return backend === "python" ? "Python · CDTunnel" : tx("原生 RSD", "Native RSD");
}

export function canManageVPN() {
  return typeof VPN !== "undefined" && typeof VPN?.getState === "function" &&
    typeof VPN.start === "function" && typeof VPN.localDevVPN?.getState === "function" &&
    typeof VPN.localDevVPN.setEnabled === "function";
}
