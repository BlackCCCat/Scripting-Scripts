// Independent Lockdownd direct verification and tunnel session manager.
// Connects straight to lockdownd:62078 on Wi-Fi or Personal Hotspot via
// python/lockdown_direct.py without VPN, proxy, or any RP pairing record.

import { createServer, type Socket } from "node:net";
import { Script } from "scripting";
import { concat, fromUtf8, toBase64, toHex, utf8 } from "../../core/bytes";
import { debugLog } from "../../core/debug";
import { tx } from "../../core/i18n";
import { equalBytes } from "../../core/srp";
import { BufferedReader, withTimeout, type ByteStream } from "../../core/stream";
import { connectTCP, wrapSocket } from "../../core/tcp";
import { AFC, type Tunnel } from "../bridge";
import { localTunnel } from "../localTunnel";
import { PairingValidationError } from "../lockdownValidation";
import { loadLockdownCredentials, type LockdownCredentials } from "../pairingFiles";
import { decodePlist, encodeXmlPlist, isPlistDict } from "../plist";
import { attachIpv6, loadStack, type Stack } from "../wasm/transport";

export type DirectInterfaceKind = "wifi" | "hotspot" | "other";
export type DirectInterfaceCandidate = { name: string; ip: string };
export type LockdownStageStatus = "passed" | "failed" | "skipped" | "pending";
export type LockdownStageOutcome = { status: LockdownStageStatus; detail?: string };

export interface LockdownVerifyResult {
  ok: boolean;
  cancelled?: boolean;
  interfaceKind: DirectInterfaceKind | null;
  unauthorizedBlocked: boolean | null;
  elapsedMs: number;
  error?: string;
  stages: {
    offline: LockdownStageOutcome;
    trust: LockdownStageOutcome;
    readOnly: LockdownStageOutcome;
    close: LockdownStageOutcome;
  };
}

export interface DirectHost {
  call(payload: Record<string, unknown>, timeoutMs: number): Promise<Record<string, unknown>>;
  cancel(targetId?: number): void;
  close(): Promise<boolean>;
  readonly exited: Promise<void>;
}

const VIRTUAL_INTERFACE_PREFIX = /^(utun|ipsec|awdl|llw|nan|anpi|lo|pdp_ip)/;

function isUsableIPv4(address: string): boolean {
  const parts = address.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)) return false;
  return address !== "0.0.0.0" && !address.startsWith("127.") && !address.startsWith("169.254.");
}

function interfaceRank(name: string): number {
  if (name === "en0") return 0;
  if (name === "bridge100") return 1;
  return 2;
}

/** Collect non-loopback, non-virtual IPv4 candidates via Scripting's Device API (no FFI/ctypes). */
export function directCandidateInterfaces(): DirectInterfaceCandidate[] {
  if (typeof Device === "undefined" || typeof Device.networkInterfaces !== "function") return [];
  const all = Device.networkInterfaces();
  const seen = new Set<string>();
  const found: DirectInterfaceCandidate[] = [];
  for (const name of Object.keys(all)) {
    if (!name || VIRTUAL_INTERFACE_PREFIX.test(name)) continue;
    const entries = all[name];
    if (!Array.isArray(entries)) continue;
    for (const item of entries) {
      if (item.family !== "IPv4" || item.isInternal) continue;
      const ip = item.address.trim();
      if (!isUsableIPv4(ip)) continue;
      const key = `${name}:${ip}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ name, ip });
    }
  }
  return found.sort((a, b) => interfaceRank(a.name) - interfaceRank(b.name) || a.name.localeCompare(b.name));
}

export type ConnectionRoute =
  | { kind: "rp" }
  | { kind: "direct" }
  | { kind: "error"; message: string };

/**
 * Decide whether a new connection uses RP loopback or Lockdownd Direct.
 * Only auto-switches when Proxy App is selected and the private toggle is on.
 */
export function resolveConnectionRoute(options: {
  lockdownSelected: boolean;
  source: "builtIn" | "proxyApp";
  autoDirect: boolean;
  hasLockdownRecord: boolean;
}): ConnectionRoute {
  if (options.lockdownSelected) return { kind: "direct" };
  if (options.source !== "proxyApp" || !options.autoDirect) return { kind: "rp" };
  if (typeof Device === "undefined" || typeof Device.networkInterfaces !== "function") return { kind: "rp" };
  const interfaces = directCandidateInterfaces();
  if (interfaces.some((item) => item.name === "en0")) return { kind: "rp" };
  if (!interfaces.length) {
    return {
      kind: "error",
      message: tx(
        "当前未连接 Wi-Fi，且未检测到个人热点。请连接 Wi-Fi 或开启个人热点后重试。",
        "Wi-Fi is disconnected and no Personal Hotspot was detected. Connect to Wi-Fi or turn on Personal Hotspot, then retry.",
      ),
    };
  }
  if (!options.hasLockdownRecord) {
    return {
      kind: "error",
      message: tx(
        "当前未连接 Wi-Fi，已切换为 Lockdownd 直连，但尚未导入有效的 Lockdownd 配对记录。请先在回环中导入记录或连接 Wi-Fi。",
        "Wi-Fi is disconnected. Lockdownd Direct requires a valid Lockdownd pairing record. Import one in Loopback or connect to Wi-Fi.",
      ),
    };
  }
  return { kind: "direct" };
}

export function directVerifyMissing(): string[] {
  const missing: string[] = [];
  if (typeof Python === "undefined" || typeof Python.runFile !== "function") missing.push("Python.runFile");
  if (typeof Device === "undefined" || typeof Device.networkInterfaces !== "function") {
    missing.push("Device.networkInterfaces");
  }
  return missing;
}

export function directTunnelMissing(): string[] {
  const missing = directVerifyMissing();
  const runtime = (globalThis as { WebAssembly?: { Module?: unknown; Instance?: unknown } }).WebAssembly;
  if (!runtime?.Module || !runtime?.Instance) missing.push("WebAssembly");
  return missing;
}

export function formatInterfaceKind(kind: DirectInterfaceKind | null): string {
  if (kind === "wifi") return "Wi-Fi";
  if (kind === "hotspot") return tx("个人热点", "Personal Hotspot");
  if (kind === "other") return tx("其他本地接口", "Other local interface");
  return tx("无可用接口", "No interface");
}

function randomToken(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(16)));
}

function encodeFields(credentials: LockdownCredentials): Record<string, string> {
  return {
    hostId: credentials.hostId,
    systemBuid: credentials.systemBuid,
    udid: credentials.udid,
    hostCertificate: toBase64(credentials.hostCertificate),
    hostPrivateKey: toBase64(credentials.hostPrivateKey),
    deviceCertificate: toBase64(credentials.deviceCertificate),
  };
}

function createAbortError(): Error {
  const error = new Error(tx("已取消操作。", "Operation cancelled."));
  error.name = "AbortError";
  return error;
}

function defaultHostRunner(controlPort: number, controlToken: string): Promise<void> {
  const cwd = Script.directory + "/python";
  return Python.runFile(cwd + "/lockdown_direct.py", {
    cwd,
    queryParameters: { controlPort: String(controlPort), controlToken },
  }).then(() => undefined);
}

export async function startDirectHost(
  runner: (port: number, token: string) => Promise<void> = defaultHostRunner,
  timeoutMs = 8000,
): Promise<DirectHost> {
  const controlToken = randomToken();
  const expected = utf8(controlToken + "\n");
  let activeSocket: Socket | null = null;
  let closed = false;
  let nextId = 1;
  let buffered = new Uint8Array(0);
  const waiting = new Map<number, (message: Record<string, unknown>) => void>();

  let resolveReady!: (socket: Socket) => void;
  let rejectReady!: (error: unknown) => void;
  const ready = new Promise<Socket>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  void ready.catch(() => undefined);

  function settleAll(error: string) {
    for (const waiter of waiting.values()) waiter({ ok: false, error });
    waiting.clear();
  }

  function handleData(chunk: Uint8Array) {
    const joined = new Uint8Array(buffered.length + chunk.length);
    joined.set(buffered);
    joined.set(chunk, buffered.length);
    buffered = joined;
    for (;;) {
      const nl = buffered.indexOf(10);
      if (nl === -1) return;
      const line = fromUtf8(buffered.subarray(0, nl));
      buffered = buffered.subarray(nl + 1);
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }
      const id = typeof message.id === "number" ? message.id : -1;
      const waiter = waiting.get(id);
      if (!waiter) continue;
      waiting.delete(id);
      waiter(message);
    }
  }

  const server = createServer((socket) => {
    if (activeSocket || closed) {
      socket.destroy();
      return;
    }
    const stream = wrapSocket(socket);
    const reader = new BufferedReader(stream);
    void (async () => {
      try {
        const tokenBytes = await withTimeout(reader.readExact(expected.length), 3000, "Direct control auth timeout");
        if (!equalBytes(tokenBytes, expected) || activeSocket || closed) {
          socket.destroy();
          return;
        }
        activeSocket = socket;
        server.close();
        socket.on("close", () => settleAll("Direct host disconnected"));
        socket.on("error", () => settleAll("Direct host socket error"));
        resolveReady(socket);
        for (;;) {
          const part = await reader.readSome();
          if (!part) break;
          handleData(part);
        }
      } catch (error) {
        if (!activeSocket) {
          socket.destroy();
          rejectReady(error);
        }
      } finally {
        settleAll("Direct host closed");
      }
    })();
  });
  server.on("error", rejectReady);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port: 0 }, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  const addr = server.address();
  if (!addr) {
    server.close();
    throw new Error("Direct control listener unavailable");
  }

  const exited = runner(addr.port, controlToken).catch(() => undefined).finally(() => {
    closed = true;
    if (server.listening) server.close();
    activeSocket?.destroy();
    settleAll("Direct host exited");
  });
  void exited.then(() => {
    if (!activeSocket) rejectReady(new Error("Direct host exited before connecting"));
  });

  let socket: Socket;
  try {
    socket = await withTimeout(ready, timeoutMs, "Direct host start timeout");
  } catch (error) {
    closed = true;
    if (server.listening) server.close();
    await withTimeout(exited, 1500, "Direct host exit timeout").catch(() => undefined);
    throw error;
  }

  function writeJson(payload: Record<string, unknown>) {
    if (closed || !socket.writable) throw new Error("Direct host closed");
    socket.write(utf8(JSON.stringify(payload) + "\n"));
  }

  function call(payload: Record<string, unknown>, callTimeoutMs: number): Promise<Record<string, unknown>> {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error(tx("Lockdownd 操作超时。", "Lockdownd operation timed out.")));
      }, callTimeoutMs);
      waiting.set(id, (message) => {
        clearTimeout(timer);
        resolve(message);
      });
      try {
        writeJson({ ...payload, id });
      } catch (error) {
        clearTimeout(timer);
        waiting.delete(id);
        reject(error);
      }
    });
  }

  function cancel(targetId?: number) {
    if (closed || !socket.writable) return;
    try {
      writeJson({ id: nextId++, cmd: "cancel", ...(targetId !== undefined ? { targetId } : {}) });
    } catch {
      // Closing the socket immediately after handles any broken pipe.
    }
  }

  async function close(): Promise<boolean> {
    if (closed) return true;
    closed = true;
    let acked = false;
    try {
      if (socket.writable) {
        const reply = await withTimeout(
          new Promise<Record<string, unknown>>((resolve) => {
            const id = nextId++;
            waiting.set(id, resolve);
            socket.write(utf8(JSON.stringify({ id, cmd: "close" }) + "\n"));
          }),
          2500,
          "Direct close timeout",
        ).catch(() => null);
        acked = reply?.ok === true && reply?.closed === true;
      }
    } finally {
      if (server.listening) server.close();
      socket.destroy();
      await withTimeout(exited, 2500, "Direct host exit timeout").catch(() => undefined);
    }
    return acked;
  }

  return { call, cancel, close, exited };
}

function emptyResult(elapsedMs: number): LockdownVerifyResult {
  return {
    ok: false,
    interfaceKind: null,
    unauthorizedBlocked: null,
    elapsedMs,
    stages: {
      offline: { status: "pending" },
      trust: { status: "pending" },
      readOnly: { status: "pending" },
      close: { status: "pending" },
    },
  };
}

function asKind(value: unknown): DirectInterfaceKind | null {
  return value === "wifi" || value === "hotspot" || value === "other" ? value : null;
}

export async function verifyLockdownOnce(options: {
  signal?: AbortSignal;
  timeoutMs?: number;
  onStep?: (result: LockdownVerifyResult) => void;
  startHost?: () => Promise<DirectHost>;
} = {}): Promise<LockdownVerifyResult> {
  const started = Date.now();
  const timeoutMs = options.timeoutMs ?? 20_000;
  const emit = (snapshot: LockdownVerifyResult) => {
    options.onStep?.({
      ...snapshot,
      stages: {
        offline: { ...snapshot.stages.offline },
        trust: { ...snapshot.stages.trust },
        readOnly: { ...snapshot.stages.readOnly },
        close: { ...snapshot.stages.close },
      },
    });
  };
  const result = emptyResult(0);
  emit(result);

  if (options.signal?.aborted) {
    result.cancelled = true;
    result.error = tx("已取消验证。", "Verification cancelled.");
    result.stages = {
      offline: { status: "skipped" },
      trust: { status: "skipped" },
      readOnly: { status: "skipped" },
      close: { status: "skipped" },
    };
    result.elapsedMs = Date.now() - started;
    emit(result);
    return result;
  }

  // Stage 1: Offline file & certificate validation (never modifies or deletes the record).
  let loaded: ReturnType<typeof loadLockdownCredentials>;
  try {
    loaded = loadLockdownCredentials();
    result.stages.offline = { status: "passed" };
    emit(result);
  } catch (error) {
    const message = error instanceof PairingValidationError
      ? error.message
      : tx("Lockdownd 记录无效。", "Invalid Lockdownd record.");
    result.error = message;
    result.stages = {
      offline: { status: "failed", detail: message },
      trust: { status: "skipped" },
      readOnly: { status: "skipped" },
      close: { status: "skipped" },
    };
    result.elapsedMs = Date.now() - started;
    debugLog("direct", "verify offline=failed");
    emit(result);
    return result;
  }

  if (!options.startHost) {
    const missing = directVerifyMissing();
    if (missing.length) {
      loaded.dispose();
      const message = tx("当前版本缺少 ", "Missing ") + missing.join(", ");
      result.error = message;
      result.stages.trust = { status: "failed", detail: message };
      result.stages.readOnly = { status: "skipped" };
      result.stages.close = { status: "skipped" };
      result.elapsedMs = Date.now() - started;
      emit(result);
      return result;
    }
  }

  const interfaces = directCandidateInterfaces();
  if (!interfaces.length) {
    loaded.dispose();
    const message = tx("未检测到可用的 Wi-Fi 或个人热点接口。", "No Wi-Fi or Personal Hotspot interface available.");
    result.error = message;
    result.stages.trust = { status: "failed", detail: message };
    result.stages.readOnly = { status: "skipped" };
    result.stages.close = { status: "passed" };
    result.elapsedMs = Date.now() - started;
    debugLog("direct", "verify trust=failed reason=no_interface");
    emit(result);
    return result;
  }

  let host: DirectHost | null = null;
  let aborted = false;
  const onAbort = () => {
    aborted = true;
    host?.cancel();
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    if (options.signal?.aborted) throw createAbortError();
    host = await (options.startHost ? options.startHost() : startDirectHost());
    if (options.signal?.aborted) throw createAbortError();

    const fields = encodeFields(loaded.credentials);
    let reply: Record<string, unknown>;
    try {
      reply = await host.call({ cmd: "verify", fields, interfaces }, timeoutMs);
    } finally {
      fields.hostCertificate = "";
      fields.hostPrivateKey = "";
      fields.deviceCertificate = "";
      fields.hostId = "";
      fields.systemBuid = "";
      fields.udid = "";
    }

    if (reply.ok !== true) {
      const message = typeof reply.error === "string" && reply.error
        ? reply.error
        : tx("独立验证失败。", "Direct verification failed.");
      result.error = message;
      result.stages.trust = { status: "failed", detail: message };
      result.stages.readOnly = { status: "skipped" };
    } else {
      result.interfaceKind = asKind(reply.interface);
      result.unauthorizedBlocked = typeof reply.unauthorizedBlocked === "boolean" ? reply.unauthorizedBlocked : null;
      const trust = (reply.trust ?? {}) as { ok?: unknown; error?: unknown };
      const readOnly = (reply.readOnly ?? {}) as { ok?: unknown; key?: unknown; error?: unknown };
      const closeStage = (reply.close ?? {}) as { ok?: unknown; error?: unknown };

      if (trust.ok === true) {
        result.stages.trust = { status: "passed", detail: formatInterfaceKind(result.interfaceKind) };
        if (readOnly.ok === true) {
          result.stages.readOnly = {
            status: "passed",
            detail: typeof readOnly.key === "string" ? readOnly.key : undefined,
          };
        } else {
          const detail = typeof readOnly.error === "string" && readOnly.error
            ? readOnly.error
            : tx("只读查询未返回有效结果。", "Read-only query returned no value.");
          result.stages.readOnly = { status: "failed", detail };
          result.error = detail;
        }
      } else {
        const err = typeof trust.error === "string" ? trust.error : "";
        const detail =
          err === "InvalidHostID"
            ? tx("设备不信任此配对记录（InvalidHostID）。", "Device does not trust this record (InvalidHostID).")
            : err === "PairingDialogResponsePending"
              ? tx("请在设备上确认信任提示。", "Confirm the trust prompt on the device.")
              : err.includes("device certificate mismatch")
                ? tx("设备证书与配对记录不匹配。", "Device certificate does not match the pairing record.")
                : err === "cancelled"
                  ? tx("已取消验证。", "Verification cancelled.")
                  : err || tx("无法确认设备信任。", "Could not confirm device trust.");
        if (err === "cancelled" || aborted) result.cancelled = true;
        result.stages.trust = { status: "failed", detail };
        result.stages.readOnly = { status: "skipped" };
        result.error = detail;
      }

      if (closeStage.ok === true) {
        result.stages.close = { status: "passed" };
      } else {
        const detail = typeof closeStage.error === "string" && closeStage.error
          ? closeStage.error
          : tx("会话未能正常关闭。", "Session did not close cleanly.");
        result.stages.close = { status: "failed", detail };
        result.error ??= detail;
      }
    }
  } catch (error) {
    if (aborted || options.signal?.aborted) {
      result.cancelled = true;
      result.error = tx("已取消验证。", "Verification cancelled.");
    } else {
      result.error = error instanceof Error ? error.message : String(error);
    }
    if (result.stages.trust.status === "pending") result.stages.trust = { status: "failed", detail: result.error };
    if (result.stages.readOnly.status === "pending") result.stages.readOnly = { status: "skipped" };
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    loaded.dispose();
    const hostClosed = host ? await host.close().catch(() => false) : true;
    if (!hostClosed) {
      result.stages.close = {
        status: "failed",
        detail: tx("独立会话后台退出未确认。", "Background host shutdown not confirmed."),
      };
    } else if (result.stages.close.status === "pending") {
      result.stages.close = { status: "passed" };
    }
    result.elapsedMs = Date.now() - started;
  }

  result.ok =
    !result.cancelled &&
    result.stages.offline.status === "passed" &&
    result.stages.trust.status === "passed" &&
    result.stages.readOnly.status === "passed" &&
    result.stages.close.status === "passed";

  debugLog(
    "direct",
    `verify ok=${result.ok} offline=${result.stages.offline.status} trust=${result.stages.trust.status}` +
      ` readOnly=${result.stages.readOnly.status} close=${result.stages.close.status}` +
      ` iface=${result.interfaceKind ?? "none"} unauthBlocked=${String(result.unauthorizedBlocked)}` +
      ` ms=${result.elapsedMs}`,
  );
  emit(result);
  return result;
}

function frameXmlPlist(obj: Record<string, string>): Uint8Array {
  const body = encodeXmlPlist(obj);
  const head = new Uint8Array(4);
  new DataView(head.buffer).setUint32(0, body.length, false);
  return concat(head, body);
}

/**
 * Adapt a direct Classic lockdownd service stream (no RSDCheckin) so existing
 * RSD clients can run their standard RSDCheckin + StartService handshake once
 * and then stream raw service frames directly without CoreDeviceProxy.
 */
export function rsdCheckinShim(inner: ByteStream, serviceName: string): ByteStream {
  let checkedIn = false;
  let closed = false;
  let pendingWrite: Uint8Array = new Uint8Array(0);
  let replyBuffer: Uint8Array = new Uint8Array(0);
  let waiter: (() => void) | null = null;

  function wake() {
    const fn = waiter;
    waiter = null;
    fn?.();
  }

  return {
    async read(max: number) {
      while (!replyBuffer.length) {
        if (!checkedIn && !closed) {
          await new Promise<void>((resolve) => {
            waiter = resolve;
          });
          continue;
        }
        return inner.read(max);
      }
      const take = Math.min(max, replyBuffer.length);
      const chunk = replyBuffer.slice(0, take);
      replyBuffer = replyBuffer.subarray(take);
      return chunk;
    },
    async write(bytes: Uint8Array) {
      if (checkedIn) return inner.write(bytes);
      if (closed) throw new Error("Direct service stream closed");
      pendingWrite = pendingWrite.length ? concat(pendingWrite, bytes) : new Uint8Array(bytes);
      if (pendingWrite.length < 4) return;
      const frameSize = new DataView(pendingWrite.buffer, pendingWrite.byteOffset, 4).getUint32(0, false);
      if (!frameSize || frameSize > 65536) {
        await this.close();
        throw new Error("Invalid RSDCheckin frame length");
      }
      if (pendingWrite.length < 4 + frameSize) return;
      const message = decodePlist(pendingWrite.subarray(4, 4 + frameSize));
      if (!isPlistDict(message) || message.Request !== "RSDCheckin") {
        await this.close();
        throw new Error("Expected RSDCheckin handshake");
      }
      const trailing = pendingWrite.subarray(4 + frameSize);
      pendingWrite = new Uint8Array(0);
      replyBuffer = concat(
        frameXmlPlist({ Request: "RSDCheckin" }),
        frameXmlPlist({ Request: "StartService", Service: serviceName }),
      );
      checkedIn = true;
      wake();
      if (trailing.length) await inner.write(trailing);
    },
    async close() {
      if (closed) return;
      closed = true;
      pendingWrite = new Uint8Array(0);
      replyBuffer = new Uint8Array(0);
      wake();
      await inner.close();
    },
  };
}

async function openDirectAfc(host: DirectHost): Promise<ByteStream> {
  const dataToken = randomToken();
  const reply = await host.call({ cmd: "afc", dataToken }, 10_000);
  if (reply.ok !== true) {
    throw new Error(typeof reply.error === "string" && reply.error ? reply.error : "direct afc refused");
  }
  const port = Number(reply.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("direct afc returned invalid port");
  }
  const stream = await connectTCP("127.0.0.1", port, 5000);
  try {
    await stream.write(utf8(dataToken));
    debugLog("direct", `afc fast-path ssl=${reply.ssl === true}`);
    return rsdCheckinShim(stream, AFC);
  } catch (error) {
    await stream.close().catch(() => undefined);
    throw error;
  }
}

export async function openDirectTunnel(options: {
  signal?: AbortSignal;
  timeoutMs?: number;
  onStep?: (message: string) => void;
  startHost?: () => Promise<DirectHost>;
  stack?: Stack;
} = {}): Promise<Tunnel> {
  const step = options.onStep ?? (() => {});
  const timeoutMs = options.timeoutMs ?? 25_000;
  if (!options.startHost) {
    const missing = directTunnelMissing();
    if (missing.length) {
      throw new Error(tx("Lockdownd 直连缺少运行组件：", "Lockdownd Direct is missing: ") + missing.join(", "));
    }
  }
  step(tx("正在离线校验 Lockdownd 记录…", "Checking Lockdownd record offline…"));
  const loaded = loadLockdownCredentials();
  const interfaces = directCandidateInterfaces();
  if (!interfaces.length) {
    loaded.dispose();
    throw new Error(tx("未检测到可用的 Wi-Fi 或个人热点接口。", "No Wi-Fi or Personal Hotspot interface available."));
  }
  let host: DirectHost | null = null;
  let dataStream: ByteStream | null = null;
  const onAbort = () => {
    host?.cancel();
    void dataStream?.close().catch(() => undefined);
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });

  try {
    if (options.signal?.aborted) throw createAbortError();
    const stack = options.stack ?? loadStack();
    step(tx("正在直连 lockdownd 并建立加密隧道…", "Connecting to lockdownd and opening tunnel…"));
    host = await (options.startHost ? options.startHost() : startDirectHost());
    if (options.signal?.aborted) throw createAbortError();

    const dataToken = randomToken();
    const fields = encodeFields(loaded.credentials);
    let reply: Record<string, unknown>;
    try {
      reply = await host.call({ cmd: "direct", fields, dataToken, interfaces }, timeoutMs);
    } finally {
      fields.hostCertificate = "";
      fields.hostPrivateKey = "";
      fields.deviceCertificate = "";
      fields.hostId = "";
      fields.systemBuid = "";
      fields.udid = "";
      loaded.dispose();
    }

    if (options.signal?.aborted) throw createAbortError();
    if (reply.ok !== true) {
      const reason = typeof reply.error === "string" && reply.error
        ? reply.error
        : tx("Lockdownd 直连失败。", "Lockdownd direct connection failed.");
      throw new Error(reason);
    }
    const port = Number(reply.port);
    const address = String(reply.address ?? "");
    const serverAddress = String(reply.serverAddress ?? "");
    const serverRSDPort = Number(reply.serverRSDPort);
    const mtu = Number(reply.mtu);
    const kind = asKind(reply.interface);
    if (
      !Number.isInteger(port) || port < 1 || port > 65535 ||
      !Number.isInteger(serverRSDPort) || serverRSDPort < 1 || serverRSDPort > 65535 ||
      !Number.isInteger(mtu) || mtu < 1280 || mtu > 16384 ||
      !address || !serverAddress
    ) {
      throw new Error(tx("CoreDeviceProxy 返回了无效的隧道参数。", "CoreDeviceProxy returned invalid tunnel parameters."));
    }

    const rawStream = await connectTCP("127.0.0.1", port, 5000);
    dataStream = rawStream;
    await rawStream.write(utf8(dataToken));
    const reader = new BufferedReader(rawStream);
    const cipher = "Lockdownd · " + formatInterfaceKind(kind);
    const ipv6 = attachIpv6(stack, rawStream, reader, {
      address,
      serverAddress,
      serverRSDPort,
      mtu,
      tls: "TLSv1.2",
      cipher,
    });

    const activeHost = host;
    let closing = false;
    const closeAll = async () => {
      if (closing) return;
      closing = true;
      await ipv6.close().catch(() => undefined);
      await activeHost.close().catch(() => undefined);
    };
    const finished = Promise.race([ipv6.finished, activeHost.exited]).finally(() => {
      void closeAll();
    });

    step(tx("正在读取 RSD 服务表…", "Reading RSD services…"));
    const dialService = async (name: string, servicePort: number): Promise<ByteStream> => {
      if (name === AFC) {
        try {
          return await openDirectAfc(activeHost);
        } catch {
          debugLog("direct", "afc fallback=CoreDeviceProxy");
        }
      }
      return ipv6.connect(servicePort);
    };
    const tunnel = await localTunnel("lockdown", {
      info: ipv6.info,
      mtu: ipv6.mtu,
      finished,
      connect: ipv6.connect,
      dialService,
      close: closeAll,
    });
    debugLog("direct", `tunnel open iface=${kind ?? "none"} services=${tunnel.services.size} rsdPort=${serverRSDPort}`);
    host = null;
    dataStream = null;
    return tunnel;
  } catch (error) {
    loaded.dispose();
    await dataStream?.close().catch(() => undefined);
    await host?.close().catch(() => undefined);
    throw error;
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
  }
}
