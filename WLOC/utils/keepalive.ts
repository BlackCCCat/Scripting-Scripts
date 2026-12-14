// 定位会话持有 WLOC 的后台保活请求，Loopback 独立管理自己的保活。
import { debugLog, describeError } from "../core/debug";

let requested = false;

/**
 * 每次都真的调一遍 `keepAlive()`，不因为已登记就跳过：保活靠的是共享音频引擎，
 * 来一通电话就会被打断（`getState().status` 变 `interrupted`），这时重调才能把
 * 它接回来。重复调用本身是幂等的。
 *
 * **不要按 `Script.env` 预判能不能用。** 文档和 dts 都写着「仅 `index` 可用」，
 * 据此拦掉首页 Tab 是 2.7.1 的错——Tab 跑在主 App 里，保活照常生效，拦掉的结果
 * 是蜂窝下切走几分钟必掉线。能不能用问 `keepAlive()` 自己：系统拒绝会 resolve
 * 成 false，环境不允许会 reject。
 *
 * @returns 保活是否真的起来了
 * @throws 环境不允许时 `keepAlive()` 自己会抛，交给调用方处理
 */
export async function retainKeepAlive(): Promise<boolean> {
  const started = await BackgroundKeeper.keepAlive();
  requested = true;
  debugLog("keepalive", `keepAlive() 返回 ${started}`);
  return started;
}

export async function releaseKeepAlive(): Promise<void> {
  if (!requested) return;
  requested = false;
  await BackgroundKeeper.stopKeepAlive().catch((error) => {
    debugLog("keepalive", "停保活出错", describeError(error));
  });
}
