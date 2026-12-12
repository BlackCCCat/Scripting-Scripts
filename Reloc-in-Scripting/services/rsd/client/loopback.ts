// Portable client. Copy this file into the calling script.
import { createConnection } from "node:net";

export const LOOPBACK_SCRIPT = "Loopback";

export type LoopbackStatus = {
  status: "paired" | "tunnel_open" | "not_paired" | "tunnel_closed" | "unsupported" | "error";
  backend?: "native" | "python";
  sessionId?: string;
  plistChannel?: boolean;
  serviceCount?: number;
  locationAvailable?: boolean;
  serverAddress?: string;
  rsdPort?: number;
  ready?: boolean;
  released?: boolean;
  /** 本版本是否有 VPN / RSD 接口；缺省视为 true。 */
  supported?: boolean;
  /** 不支持时的缺口清单。 */
  missing?: string[];
  message?: string;
};

type LoopbackCommand =
  | "status"
  | "ensureTunnel"
  | "releaseTunnel"
  | "developerImageStatus"
  | "downloadDeveloperImage"
  | "ensureDeveloperImage";

/** Loopback 自己缓存的开发者镜像文件状态。 */
export type DeveloperImageCache = {
  present: number;
  total: number;
  bytes: number;
  ready: boolean;
  missing: string[];
  files: Array<{ file: string; size: number; present: boolean }>;
  /** 0..1；没有下载时为 null。 */
  progress: number | null;
  busy: boolean;
  failure: string;
  baseUrl: string;
};

export type DeveloperImageStatusResult = {
  status: "ok";
  cache: DeveloperImageCache;
};

export type DeveloperImageDownloadResult = {
  status: "started" | "already_ready" | "busy" | "error";
  cache: DeveloperImageCache;
  message?: string;
};

export type EnsureDeveloperImageResult = {
  status: "installed" | "already_installed" | "already_mounted"
    | "not_paired" | "unsupported" | "busy" | "error";
  ready: boolean;
  version?: string;
  stage?: string;
  cache: DeveloperImageCache;
  message?: string;
  supported?: boolean;
  missing?: string[];
};

async function call(command: LoopbackCommand, timeout = 180_000): Promise<LoopbackStatus> {
  return ScriptSession.call<LoopbackStatus>({
    name: LOOPBACK_SCRIPT,
    message: { command },
    timeout,
  });
}

/** 查询 A 当前是否已有配对/隧道。 */
export function loopbackStatus(timeout = 180_000): Promise<LoopbackStatus> {
  return call("status", timeout);
}

/** 请求 A 串行确保隧道就绪；成功后将状态传给 attachLoopbackTunnel。 */
export function openLoopback(timeout = 180_000): Promise<LoopbackStatus> {
  return call("ensureTunnel", timeout);
}

/** 请求 A 释放 A 自己的隧道句柄，Python 会话结束会同时关闭依赖它的通道。 */
export function closeLoopback(sessionId?: string): Promise<LoopbackStatus> {
  if (!sessionId) return call("releaseTunnel");
  return ScriptSession.call<LoopbackStatus>({
    name: LOOPBACK_SCRIPT, message: { command: "releaseTunnel", sessionId }, timeout: 180_000,
  });
}

/** 查询 A 缓存的开发者镜像文件；不连设备、不打开 UI。 */
export function developerImageStatus(timeout = 10_000): Promise<DeveloperImageStatusResult> {
  return ScriptSession.call<DeveloperImageStatusResult>({
    name: LOOPBACK_SCRIPT,
    message: { command: "developerImageStatus" },
    timeout,
  });
}

/** 请求 A 启动/复用后台下载；立即返回，进度用 developerImageStatus 查询。 */
export function downloadDeveloperImage(timeout = 10_000): Promise<DeveloperImageDownloadResult> {
  return ScriptSession.call<DeveloperImageDownloadResult>({
    name: LOOPBACK_SCRIPT,
    message: { command: "downloadDeveloperImage" },
    timeout,
  });
}

/**
 * 确保镜像文件在 Loopback 的缓存里；缺失时自动下载并等待完成。
 *
 * 这是给“需要开发者镜像”的脚本用的：不要提示用户去页面点下载，直接调用它。
 * 默认最多等 5 分钟；下载本身在 Loopback 的后台队列里，调用方超时不会撤销已接受的工作。
 */
export async function ensureLoopbackImageFiles(options: {
  pollMs?: number;
  timeoutMs?: number;
} = {}): Promise<DeveloperImageCache> {
  const pollMs = options.pollMs ?? 2_000;
  const deadline = Date.now() + (options.timeoutMs ?? 300_000);

  let cache = (await developerImageStatus()).cache;
  if (cache.ready) return cache;

  if (!cache.busy) {
    const started = await downloadDeveloperImage();
    if (started.status === "error") {
      throw new Error(started.message ?? started.cache.failure ?? "开发者镜像下载启动失败");
    }
    cache = started.cache;
  }

  while (Date.now() < deadline) {
    if (cache.ready) return cache;
    if (!cache.busy && cache.failure) throw new Error(cache.failure);
    await new Promise<void>((resolve) => setTimeout(resolve, pollMs, undefined));
    cache = (await developerImageStatus()).cache;
  }

  throw new Error(
    cache.failure ||
      `开发者镜像下载超时：${cache.present}/${cache.total}，${cache.bytes} 字节`,
  );
}

/**
 * 检查并安装开发者镜像；缺文件时 Loopback 会自动下载，不需要用户去页面点按钮。
 *
 * 建议 timeout 使用 300000；安装会串行占用 Loopback 的服务。
 */
export function ensureLoopbackDeveloperImage(timeout = 300_000): Promise<EnsureDeveloperImageResult> {
  return ScriptSession.call<EnsureDeveloperImageResult>({
    name: LOOPBACK_SCRIPT,
    message: { command: "ensureDeveloperImage" },
    timeout,
  });
}

type Service = { name: string; port: number };
type ServiceTarget = { serviceName: string; port?: never } | { port: number; serviceName?: never };
export interface LoopbackConnection {
  read(maximum?: number): Promise<Uint8Array | null>;
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
}
export interface LoopbackTunnel {
  getState(): Promise<{ state: string; id: string; serverAddress: string; rsdPort: number }>;
  listServices(options?: { refresh?: boolean; timeout?: number }): Promise<Service[]>;
  resolveService(options: { serviceName: string; timeout?: number }): Promise<Service>;
  connect(options: ServiceTarget & { timeout?: number }): Promise<LoopbackConnection>;
  close(): Promise<void>;
}

type ChannelReply = LoopbackStatus & { port?: number; token?: string; services?: Record<string, number> };

function connectChannel(reply: ChannelReply, onClose: (stream: LoopbackConnection) => void): Promise<LoopbackConnection> {
  const { port, token } = reply;
  if (!port || !Number.isInteger(port) || port < 1 || port > 65535 || !token || !/^[0-9a-f]{64}$/.test(token)) {
    throw new Error(reply.message || "Invalid Loopback channel");
  }
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port, noDelay: true });
    const chunks: Uint8Array[] = [];
    let buffered = 0;
    let paused = false;
    let closed = false;
    let failure: Error | undefined;
    let wake: (() => void) | undefined;
    const timer = setTimeout(() => finish(new Error("Loopback channel timed out")), 5000);
    function finish(error?: Error) {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      failure = error;
      reject(error ?? new Error("Loopback channel closed"));
      wake?.();
      onClose(stream);
      socket.destroy();
    }
    const stream: LoopbackConnection = {
      async read(maximum = 16384) {
        if (!Number.isInteger(maximum) || maximum < 1 || maximum > 16384) throw new Error("Invalid read length");
        if (wake) throw new Error("Read already pending");
        if (!chunks.length && !closed) await new Promise<void>(resume => { wake = resume; });
        wake = undefined;
        const chunk = chunks[0];
        if (!chunk) {
          if (failure) throw failure;
          return null;
        }
        const data = chunk.subarray(0, maximum);
        if (chunk.length <= maximum) chunks.shift();
        else chunks[0] = chunk.subarray(maximum);
        buffered -= data.length;
        if (paused && buffered < 512 * 1024) {
          paused = false;
          socket.resume();
        }
        return data;
      },
      write(data) {
        return new Promise<void>((done, fail) => {
          if (closed) return fail(failure ?? new Error("Loopback channel closed"));
          socket.write(data, error => error ? fail(error) : done());
        });
      },
      async close() { finish(); },
    };
    socket.on("error", finish);
    socket.on("end", () => finish());
    socket.on("close", () => finish());
    socket.on("data", (chunk: Buffer) => {
      if (closed) return;
      buffered += chunk.length;
      if (buffered > 4 * 1024 * 1024) return finish(new Error("Loopback receive buffer exceeded"));
      if (!paused && buffered >= 1024 * 1024) {
        paused = true;
        socket.pause();
      }
      chunks.push(new Uint8Array(chunk));
      wake?.();
    });
    socket.on("connect", () => {
      socket.write(new TextEncoder().encode(token), error => {
        if (error) return finish(error);
        clearTimeout(timer);
        resolve(stream);
      });
    });
  });
}

function pythonHandle(sessionId: string): LoopbackTunnel {
  let closed = false;
  const streams = new Set<LoopbackConnection>();
  async function request(command: string, args: Record<string, ScriptSession.Value>, timeout = 60000) {
    if (closed) throw new Error("Loopback handle closed");
    const reply = await ScriptSession.call<ChannelReply>({
      name: LOOPBACK_SCRIPT, message: { command, sessionId, ...args }, timeout,
    });
    if (closed || reply.sessionId !== sessionId || reply.status === "error") {
      throw new Error(reply.message || "Loopback session expired");
    }
    return reply;
  }
  async function listServices(options?: { refresh?: boolean; timeout?: number }) {
    const result = await request("listServices", { refresh: options?.refresh === true }, options?.timeout);
    if (!result.services) throw new Error(result.message || "Missing RSD directory");
    return Object.entries(result.services).map(([name, port]) => ({ name, port }));
  }
  return {
    async getState() {
      const state = await request("status", {});
      return { state: "open", id: sessionId, rsdPort: state.rsdPort!, serverAddress: state.serverAddress! };
    },
    listServices,
    async resolveService({ serviceName, timeout }) {
      const service = (await listServices({ timeout })).find(item => item.name === serviceName);
      if (!service) throw new Error(`Unknown service: ${serviceName}`);
      return service;
    },
    async connect(options) {
      const target: Record<string, ScriptSession.Value> = {};
      if (options.serviceName !== undefined) target.serviceName = options.serviceName;
      else target.port = options.port;
      const reply = await request("openServiceChannel", target, options.timeout);
      const stream = await connectChannel(reply, item => streams.delete(item));
      if (closed) {
        await stream.close();
        throw new Error("Loopback handle closed");
      }
      streams.add(stream);
      return stream;
    },
    async close() {
      closed = true;
      await Promise.all([...streams].map(stream => stream.close()));
    },
  };
}

/** Native handles remain usable with DeviceServices.adopt/openRSDSession. */
export function attachNativeLoopbackTunnel(): Promise<VPNRSDTunnel | null> {
  return loopbackAPI.rsd.attachRSDTunnel?.() ?? Promise.resolve(null);
}

/** Pass the result of openLoopback to avoid a second status request. */
export async function attachLoopbackTunnel(state?: LoopbackStatus): Promise<LoopbackTunnel | null> {
  const current = state ?? await loopbackStatus();
  if (current.backend === "python") {
    return current.ready && current.sessionId ? pythonHandle(current.sessionId) : null;
  }
  return attachNativeLoopbackTunnel();
}

// ── 版本能力 ─────────────────────────────────────────────────────────────
//
// 这个文件是要被别的脚本直接拿走的，所以探测自己写一份、不 import Loopback 内部模块。

type TunnelAPI = Pick<typeof DeviceServices, "openRSDTunnel" | "attachRSDTunnel" | "cancelRSDTunnelOpening">;

export function resolveLoopbackAPI(vpn: unknown, deviceServices?: unknown) {
  const api = vpn && typeof vpn === "object" ? vpn as VPNAPI : undefined;
  const localDev = api?.localDevVPN;
  const services = deviceServices as Partial<TunnelAPI> | undefined;
  const bind = <Method extends keyof TunnelAPI>(method: Method): TunnelAPI[Method] | undefined => {
    const owner: Partial<TunnelAPI> | undefined = typeof services?.[method] === "function" ? services : localDev;
    const candidate = owner?.[method];
    if (typeof candidate === "function") return candidate.bind(owner) as TunnelAPI[Method];
  };
  const rsd = {
    openRSDTunnel: bind("openRSDTunnel"),
    attachRSDTunnel: bind("attachRSDTunnel"),
    cancelRSDTunnelOpening: bind("cancelRSDTunnelOpening"),
  };
  const missing = !api ? ["VPN"] : !localDev ? ["VPN.localDevVPN"] : [
    ...(["getState", "setEnabled"] as const).filter(method => typeof localDev[method] !== "function")
      .map(method => `VPN.localDevVPN.${method}`),
    ...(["openRSDTunnel", "attachRSDTunnel"] as const).filter(method => !rsd[method])
      .map(method => `DeviceServices.${method}`),
  ];
  const supported = !!rsd.openRSDTunnel && !!rsd.attachRSDTunnel;
  // External reflection needs no Scripting VPN configuration API.
  if (supported) missing.length = 0;
  const optional = supported && !rsd.cancelRSDTunnelOpening ? ["DeviceServices.cancelRSDTunnelOpening"] : [];
  return { supported, missing, optional, api: supported ? api : undefined, rsd };
}

export const loopbackAPI = (() => resolveLoopbackAPI(
  typeof VPN === "undefined" ? undefined : VPN,
  typeof DeviceServices === "undefined" ? undefined : DeviceServices,
))();

/** 在调用任何 VPN / RSD 接口之前先问一句：这个版本到底支不支持。 */
export function loopbackSupport(): { supported: boolean; missing: string[]; message: string } {
  const { missing } = loopbackAPI;
  if (missing.length === 0 || (typeof Python !== "undefined" && typeof Python.runFile === "function")) {
    return { supported: true, missing: [], message: "" };
  }
  const zh = /^zh(?:[-_]|$)/i.test(Device.systemLocale);
  const list = missing.join(zh ? "、" : ", ");
  return {
    supported: false,
    missing,
    message: zh
      ? `当前 Scripting 版本不支持开发者通道相关 API（缺 ${list}）。请更新到包含 VPN / RSD 接口的版本，或改用开发版。`
      : `This Scripting build does not provide the developer-channel APIs (missing ${list}). Update to a build with VPN / RSD support, or use a development build.`,
  };
}
