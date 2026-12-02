import { STORAGE_KEYS } from "../constants";
import { debugLog, describeError } from "../core/debug";

type RestoreAck = { ok: boolean; message: string | null };

const ASK_TIMEOUT_MS = 25_000;

/** 请求正在运行的主脚本停止模拟；成功返回 null，失败返回原因。 */
export async function requestMainScriptStop(): Promise<string | null> {
  const id = Storage.get<string>(STORAGE_KEYS.sessionID) ?? null;
  if (!id) {
    Storage.remove(STORAGE_KEYS.interrupted);
    return "主脚本当前未运行，请打开 Reloc 确认。";
  }
  try {
    const ack = await ScriptSession.request<RestoreAck>(id, { type: "stop" }, { timeout: ASK_TIMEOUT_MS });
    debugLog("intent", `主脚本响应 stop: ${JSON.stringify(ack)}`);
    if (ack.ok) {
      Storage.remove(STORAGE_KEYS.interrupted);
      return null;
    }
    return ack.message ?? "停止失败";
  } catch (error) {
    debugLog("intent", "主脚本未响应", describeError(error));
    return "无法联系 Reloc 主脚本，请打开 App 停止。";
  }
}
