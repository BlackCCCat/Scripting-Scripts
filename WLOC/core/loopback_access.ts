import { Script } from "scripting";
import { LOOPBACK_SCRIPT, loopbackStatus, openLoopback, type LoopbackStatus } from "./loopback";

export const LOOPBACK_SOURCE = "https://github.com/ScriptingApp/scripts/tree/main/Loopback";

// 查询安装名，不启动服务。旧版宿主可能仍能调用服务，但无法列出脚本。
export async function loopbackInstalled(): Promise<boolean | null> {
  try {
    return (await Script.list()).some(item => item.name === LOOPBACK_SCRIPT);
  } catch {
    return null;
  }
}

const missingMessage = "请在「设置 → 连接」下载 Loopback，并在 Loopback 中完成配对。";

export async function requestLoopback(command: "status" | "ensureTunnel"): Promise<LoopbackStatus> {
  if ((await loopbackInstalled()) === false) throw new Error(missingMessage);
  try {
    const state = command === "status" ? await loopbackStatus(30_000) : await openLoopback();
    if (state.status === "unsupported" || state.status === "error") {
      throw new Error(state.message || "Loopback 服务不可用，请检查连接设置。");
    }
    return state;
  } catch (error) {
    // 旧版宿主无法列出脚本时，仍可根据调用结果区分缺失、权限和启动错误。
    const code = (error as { code?: string } | null)?.code;
    if (code === "SCRIPT_SESSION_SCRIPT_NOT_FOUND") throw new Error(missingMessage);
    if (code === "SCRIPT_INVOCATION_BLOCKED") {
      throw new Error("请在 Scripting 的「设置 → 脚本权限 → 脚本调用」中允许 WLOC 调用 Loopback。");
    }
    if (code === "SCRIPT_SESSION_SERVER_NOT_REGISTERED" || code === "SCRIPT_SESSION_START_FAILED") {
      throw new Error("Loopback 服务未启动，请检查版本并重新运行 Loopback。");
    }
    throw error;
  }
}

export function connectionName(state: LoopbackStatus & { engine?: string }): string {
  if (state.engine === "wasm") return "WASM CDTunnel";
  if (state.engine === "python") return "Python CDTunnel";
  return state.backend === "python" ? "CDTunnel" : "原生 RSD";
}
