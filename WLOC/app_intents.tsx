// WLOC 虚拟定位 —— Scripting 应用上的本机定位模拟脚本
// Copyright (C) 2026 ios151
//
// 本程序是自由软件：你可以依据自由软件基金会发布的 GNU 通用公共许可证
// （第 3 版或任何后续版本）条款重新分发和/或修改它。
//
// 分发本程序是希望它能派上用场，但不提供任何担保；甚至不包含适销性或
// 特定用途适用性的默示担保。详见 GNU 通用公共许可证。
//
// 你应当已随本程序收到一份 GNU 通用公共许可证副本（见 LICENSE）；
// 如果没有，请见 <https://www.gnu.org/licenses/>。

// 实时活动卡片上的按钮要执行的动作。
//
// 按系统要求，AppIntent 必须在这个文件里注册，卡片那边只能引用注册结果。
//
// 这里只放一个「恢复真实位置」：卡片存在的全部意义就是提醒你当前位置是假的，
// 那就该让你在锁屏上一键收尾，而不是解锁、找到 App、再点一次。

import { AppIntentManager, AppIntentProtocol, LiveActivity, Notification } from "scripting";
import { debugLog, describeError } from "./core/debug";
import { loadSessionID } from "./utils/storage";

/**
 * 主脚本处理完恢复请求后回的东西。
 *
 * 用 `type` 不用 `interface`，`message` 用 `null` 不用可选属性——两者都是为了
 * 满足 `ScriptSession.Value`：那个类型要求能 JSON 化，而 `string | undefined`
 * 不在其中，interface 也不会隐式满足它的索引签名。
 */
type RestoreAck = {
  ok: boolean;
  /** 失败原因；成功时为 null。 */
  message: string | null;
};

/**
 * 等主脚本回话的上限，取 `ScriptSession.request` 允许的最大值（100–30000）。
 * 主脚本可能需要通过 Loopback 重新打开定位服务。
 */
const ASK_TIMEOUT_MS = 30_000;

/**
 * 在锁屏/灵动岛上恢复真实位置。
 *
 * 这个 intent 跑在单独的环境里（Script.env 为 "app_intents"），界面上的状态
 * 一概拿不到。成功才收卡片；失败卡片留着、再发条通知说明原因——上一版不论
 * 成败都收卡片，结果是「卡片没了，定位还在」，比什么都不做更误导。
 */
export const RestoreLocationIntent = AppIntentManager.register({
  name: "WlocRestoreLocation",
  protocol: AppIntentProtocol.LiveActivityIntent,
  perform: async (_params: undefined) => {
    const failure = await restore();
    if (failure === null) {
      // 用静态的 endAllActivities——这里拿不到主脚本起的那个活动句柄。
      await LiveActivity.endAllActivities({ dismissTimeInterval: 0 }).catch(() => undefined);
      return;
    }
    // 点通知默认打开本脚本；恢复记录还在，启动时会接着提示恢复。
    await Notification.schedule({
      title: "没能恢复真实位置",
      body: failure.split(/[。\n]/)[0] + "。请打开 WLOC 恢复真实位置。",
    }).catch(() => false);
  },
});

// 由主脚本停止心跳并发送恢复指令。主脚本不在时保留卡片和恢复记录。
async function restore(): Promise<string | null> {
  const ack = await askMainScript();
  if (ack) return ack.ok ? null : ack.message ?? "停止失败";
  return "未收到 WLOC 的确认";
}

/** @returns 主脚本的处理结果；它不在、或者没能回话时返回 null */
async function askMainScript(): Promise<RestoreAck | null> {
  const id = loadSessionID();
  if (!id) return null;
  try {
    const ack = await ScriptSession.request<RestoreAck>(
      id,
      { type: "restore" },
      { timeout: ASK_TIMEOUT_MS },
    );
    debugLog("intent", `主脚本回话 ${JSON.stringify(ack)}`);
    return ack;
  } catch (error) {
    debugLog("intent", "主脚本未确认恢复", describeError(error));
    return null;
  }
}
