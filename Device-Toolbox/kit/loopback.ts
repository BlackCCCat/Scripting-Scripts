import { tr } from "../core/i18n";
import { Script } from "scripting";
import {
  LOOPBACK_SCRIPT,
  attachLoopbackTunnel,
  attachNativeLoopbackTunnel,
  loopbackStatus,
  openLoopback,
  type LoopbackTunnel,
} from "./client/loopback";

export type Installation = "installed" | "missing" | "unknown";
export const installHint = () => tr("请先安装 Loopback，然后到「连接设置」中重新检测。");

export class LoopbackMissingError extends Error {
  constructor() {
    super(installHint());
  }
}

/** 自动检测只读清单。旧版无法列出脚本时，用户可主动查询状态，不建立隧道。 */
export async function detectLoopback(allowStatus = false): Promise<Installation> {
  if (typeof Script.list === "function") {
    try {
      const scripts = await Script.list();
      return scripts.some(item => item.name === LOOPBACK_SCRIPT) ? "installed" : "missing";
    } catch {
      // 清单读取失败不代表未安装。
    }
  }
  if (!allowStatus || typeof ScriptSession === "undefined") return "unknown";
  try {
    await loopbackStatus(15000);
    return "installed";
  } catch (error) {
    return (error as { code?: string } | null)?.code === "SCRIPT_SESSION_SCRIPT_NOT_FOUND" ? "missing" : "unknown";
  }
}

export type Tunnel =
  | { kind: "native"; handle: VPNRSDTunnel }
  | { kind: "bridge"; handle: LoopbackTunnel };

async function acquire(): Promise<Tunnel> {
  if (await detectLoopback() === "missing") throw new LoopbackMissingError();
  if (typeof ScriptSession === "undefined" || typeof ScriptSession.call !== "function") {
    throw new Error(tr("当前 Scripting 不支持跨脚本连接，请更新 Scripting。"));
  }
  const state = await openLoopback();
  if (state.status === "not_paired") throw new Error(tr("请先在 Loopback 中完成设备配对。"));
  if (state.status !== "tunnel_open" || !state.ready) {
    throw new Error(state.message || tr("Loopback 未能建立隧道，请检查它的连接设置。"));
  }
  if (state.backend === "python") {
    const handle = await attachLoopbackTunnel(state);
    if (!handle) throw new Error(tr("Loopback 未返回有效的通道会话，请重新连接。"));
    return { kind: "bridge", handle };
  }
  if (state.backend !== undefined && state.backend !== "native") {
    throw new Error(tr("不支持此 Loopback 连接方式，请检查脚本版本。"));
  }
  const granted = await Script.requestAccess({
    localDevVPN: tr("复用 Loopback 的原生隧道，读取设备信息并使用设备管理工具。"),
  });
  if (!granted.includes("localDevVPN")) throw new Error(tr("设备工具箱未获得本地设备访问权限。"));
  const handle = await attachNativeLoopbackTunnel();
  if (!handle) throw new Error(tr("无法接入 Loopback 的原生 RSD 隧道，请确认连接仍然有效。"));
  return { kind: "native", handle };
}

export async function borrowTunnel(log: (message: string) => void) {
  log(tr("正在连接 Loopback…"));
  try {
    const tunnel = await acquire();
    try {
      log(tr("正在读取设备服务…"));
      // 两种句柄都使用现有服务表，避免在共享隧道内再次发起 RemoteXPC 握手。
      const rows = await tunnel.handle.listServices({ refresh: false, timeout: 20000 });
      const services = new Map<string, number>();
      for (const { name, port } of rows) {
        if (typeof name === "string" && name && Number.isInteger(port) && port > 0 && port <= 65535) services.set(name, port);
      }
      if (!services.size) throw new Error(tr("Loopback 返回的设备服务列表为空，请重新连接。"));
      return { tunnel, services };
    } catch (error) {
      await tunnel.handle.close().catch(() => undefined);
      throw error;
    }
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    if (code === "SCRIPT_SESSION_SCRIPT_NOT_FOUND") throw new LoopbackMissingError();
    if (code === "SCRIPT_INVOCATION_BLOCKED") throw new Error(tr("请允许设备工具箱调用 Loopback 后重试。"));
    if (code === "SCRIPT_SESSION_SERVER_NOT_REGISTERED") throw new Error(tr("Loopback 未提供跨脚本服务，请更新并运行 Loopback。"));
    if (code === "SCRIPT_SESSION_START_FAILED") throw new Error(tr("Loopback 启动失败，请单独运行它检查脚本。"));
    if (code === "SCRIPT_SESSION_TIMEOUT") throw new Error(tr("等待 Loopback 超时，请确认配对和连接状态后重试。"));
    throw error;
  }
}
