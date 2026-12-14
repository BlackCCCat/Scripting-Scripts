// API 兼容层。
//
// 为什么要有这个文件：`VPN` / `VPN.localDevVPN` / `VPNRSDTunnel` 这一套属于
// VPN 功能的接口，商店版不一定有；旧版本也会缺其中一两个（`listServices`、
// `cancelRSDTunnelOpening` 都是后加的）。
//
// 三条规矩：
// 1. **只用 `typeof` 探测**，绝不对可能不存在的全局做裸引用。裸引用是
//    `ReferenceError`，而且写在默认参数位置时连 try/catch 都兜不住。
// 2. 结果是**结构化的缺口清单**，UI、错误文案、服务命令共用同一份，不各写各的。
// 3. 「不支持」是一等结果，不是错误：服务命令返回 `unsupported`，页面给说明。

import { tx } from "../core/i18n";
import { loopbackAPI, resolveLoopbackAPI } from "../client/loopback";

/** 本脚本实际用到的隧道句柄成员。 */
export const REQUIRED_TUNNEL = ["getState", "connect", "listServices", "close"] as const;

/** 本脚本实际用到的连接成员。 */
export const REQUIRED_CONNECTION = ["read", "write", "close"] as const;

export type VpnSupport = typeof loopbackAPI;

export type TunnelSupport = Record<(typeof REQUIRED_TUNNEL)[number], boolean>;
export type ConnectionSupport = Record<(typeof REQUIRED_CONNECTION)[number], boolean>;

function has(object: unknown, name: string): boolean {
  return typeof object === "object" && object !== null && typeof (object as Record<string, unknown>)[name] === "function";
}

/** 返回用于 VPN 状态和管理操作的全局对象；不存在时返回 undefined。 */
export function currentVpnApi(): unknown {
  return typeof VPN === "undefined" ? undefined : (VPN as unknown);
}

/** 没有 VPN 接口时给用户看的话。`missing` 为空时省略括号。 */
export function unsupportedMessage(missing: string[]): string {
  if (missing.includes("rsd-sdk")) return tx("缺少 rsd-sdk，当前环境不支持通过 Shell.run 自动安装。", "rsd-sdk is missing and Shell.run is unavailable for automatic installation.");
  if (missing.includes("rsd-sdk/scripting")) return tx("rsd-sdk 无法初始化，请检查当前 Scripting 版本的 TCP 和 WebCrypto 支持。", "rsd-sdk could not initialize. Check TCP and WebCrypto support in this Scripting version.");
  if (missing.some(name => ["WebAssembly", "node:tls"].includes(name))) return tx("WASM 模式缺少 ", "WASM requires ") + missing.join(", ");
  if (missing.includes("Python.runFile")) return tx("当前版本没有 Python.runFile，无法使用 Python CDTunnel。", "Python CDTunnel requires Python.runFile.");
  return tx(
    `当前 Scripting 版本不支持开发者通道相关 API${missing.length > 0 ? `（缺 ${missing.join("、")}）` : ""}。请更新到包含 VPN / RSD 接口的版本，或改用开发版。`,
    `This Scripting build does not provide the developer-channel APIs${missing.length > 0 ? ` (missing ${missing.join(", ")})` : ""}. Update to a build with VPN / RSD support, or use a development build.`,
  );
}

/** 本版本不支持开发者通道。与网络错误区分开，调用方不要改写文案。 */
export class VpnUnsupportedError extends Error {
  readonly code = "unsupported";

  constructor(
    readonly missing: string[],
    message: string = unsupportedMessage(missing),
  ) {
    super(message);
    this.name = "VpnUnsupportedError";
  }
}

/** 对任意对象做一次能力探测；测试与降级页面都走这里，避免各处自己拼判断。 */
export const vpnSupportOf = resolveLoopbackAPI;

/** 探测当前运行时。 */
export function vpnSupport(): VpnSupport {
  return loopbackAPI;
}

/** 不满足就抛 `VpnUnsupportedError`。与探测分开，便于注入一份"缺失"的能力表来断言。 */
export function assertSupported(support: VpnSupport): VpnSupport {
  if (!support.supported) throw new VpnUnsupportedError(support.missing);
  return support;
}

/** 探测并返回可用的全局对象；不满足时抛 `VpnUnsupportedError`。 */
export function requireVpnSupport(api?: unknown): VpnSupport {
  return assertSupported(api === undefined ? vpnSupport() : vpnSupportOf(api));
}

/** 列出 `prefix` 对象上缺失的成员；`object` 不存在时全部算缺。 */
export function missingMembers(prefix: string, object: unknown, names: readonly string[]): string[] {
  const out: string[] = [];
  for (const name of names) {
    if (!has(object, name)) out.push(`${prefix}.${name}`);
  }
  return out;
}

export function tunnelSupport(tunnel: unknown): TunnelSupport {
  return {
    getState: has(tunnel, "getState"),
    connect: has(tunnel, "connect"),
    listServices: has(tunnel, "listServices"),
    close: has(tunnel, "close"),
  };
}

/** 句柄级探测：旧版本可能没有 `listServices` 之类的后加成员。 */
export function requireTunnel(tunnel: unknown): void {
  const missing = missingMembers("VPNRSDTunnel", tunnel, REQUIRED_TUNNEL);
  if (missing.length > 0) throw new VpnUnsupportedError(missing);
}

export function connectionSupport(connection: unknown): ConnectionSupport {
  return {
    read: has(connection, "read"),
    write: has(connection, "write"),
    close: has(connection, "close"),
  };
}

export function requireConnection(connection: unknown): void {
  const missing = missingMembers("VPNRSDConnection", connection, REQUIRED_CONNECTION);
  if (missing.length > 0) throw new VpnUnsupportedError(missing);
}
