// 兼容性自检：这台设备、这个版本的 Scripting，到底能不能走开发者通道。
//
// 为什么要有这一页：整条链路很长（权限 → 回环 → 配对 → 隧道 → RSD），
// 缺哪一环都只会在最后报一句「连不上」。先把能当场查的都查了，剩下的才值得去试。
//
// **判断一律用「能力探测」，不是比版本号。** 版本号只用于展示，以统一能力探测的结果为准。
//
// 自检本身**不连设备、不开隧道**：全是本地能问出来的。要真连一次，那是「验证配对记录」。

import { SHARED_KEYS, readShared, writeShared, removeShared } from "../core/shared";
import { tx } from "../core/i18n";
import type { VpnSupport } from "./apiSupport";

export type CheckState = "ok" | "warn" | "fail" | "unknown";

export interface Check {
  id?: "developerMode";
  /** 这一条查的是什么。 */
  label: string;
  state: CheckState;
  /** 查出来是什么，以及不行的话该怎么办。 */
  detail: string;
}

/** 最终结论：有 fail 就是不能用，只有 warn 是能用但得先弄点什么。 */
export function verdict(checks: Check[]): CheckState {
  if (checks.some((check) => check.state === "fail")) return "fail";
  if (checks.some((check) => check.state === "warn")) return "warn";
  if (checks.some((check) => check.state === "unknown")) return "unknown";
  return "ok";
}

export const VERDICT_TEXT: Record<CheckState, string> = {
  get ok() { return tx("兼容性检查通过", "Compatibility Checks Passed"); },
  get warn() { return tx("部分功能受限", "Limited Compatibility"); },
  get fail() { return tx("兼容性检查未通过", "Compatibility Check Failed"); },
  get unknown() { return tx("部分项目待确认", "Some Checks Pending"); },
};

// ── 一条一条查 ────────────────────────────────────────────────────────────

/**
 * iOS 主版本号。取不到返回 0。
 *
 * `systemVersion` 形如 "26.1"、"18.0.1"，取第一段。
 */
export function majorVersion(text: string): number {
  const first = /^(\d+)/.exec(text.trim());
  return first ? Number(first[1]) : 0;
}

/** 走 RemotePairing / RSD 这条路最低要 iOS 17。再早的系统是另一套协议，本脚本不支持。 */
export const MIN_IOS_MAJOR = 17;

export function checkSystem(systemVersion: string, systemName = "iOS"): Check {
  const major = majorVersion(systemVersion);
  if (major === 0) {
    return { label: tx("系统版本", "System"), state: "unknown", detail: tx("无法识别系统版本", "System version unavailable") };
  }
  if (major < MIN_IOS_MAJOR) {
    return {
      label: tx("系统版本", "System"),
      state: "fail",
      detail: tx(`当前版本 ${systemName} ${systemVersion}，RSD 需要 ${systemName} ${MIN_IOS_MAJOR} 或更高版本。`, `RSD requires ${systemName} ${MIN_IOS_MAJOR} or later. Current version is ${systemVersion}.`),
    };
  }
  return { label: tx("系统版本", "System"), state: "ok", detail: `${systemName} ${systemVersion}` };
}

/**
 * 这个版本的 Scripting 有没有开隧道的那套接口。
 *
 * 探测而不是比版本：`openRSDTunnel`、`attachRSDTunnel`、`listServices` 都是后加的，
 * 旧版本/商店版缺的就只是其中几个。逐个报出来，用户才知道差在哪里。
 */
export function checkTunnelApi(support: VpnSupport, appVersion: string): Check {
  const version = appVersion ? `Scripting ${appVersion}` : "Scripting";
  if (!support.supported) {
    return {
      label: tx("隧道接口", "Tunnel API"),
      state: "fail",
      detail: tx(`原生 RSD 缺少 ${support.missing.join("、")}，可选择自动或 Python。`, `Native RSD lacks ${support.missing.join(", ")}. Select Automatic or Python.`),
    };
  }
  if (support.optional.length > 0) {
    return {
      label: tx("隧道接口", "Tunnel API"),
      state: "warn",
      detail: tx(`${version} 缺少可选接口 ${support.optional.join("、")}，无法取消连接请求。`, `${version} lacks ${support.optional.join(", ")}. Connection requests cannot be cancelled.`),
    };
  }
  return { label: tx("隧道接口", "Tunnel API"), state: "ok", detail: tx(`${version}，RSD 接口齐全`, `${version}: RSD APIs available`) };
}

/** 没有 Bonjour 就只能退回端口扫描，慢而且蜂窝下基本找不到——能用，但该说一声。 */
export function checkBonjour(present: boolean): Check {
  return present
    ? { label: tx("Bonjour 发现", "Bonjour discovery"), state: "ok", detail: tx("支持自动发现配对服务", "Pairing service discovery is available.") }
    : {
        label: tx("Bonjour 发现", "Bonjour discovery"),
        state: "warn",
        detail: tx("Bonjour 不可用。将尝试通过端口查找配对服务，建议使用 Wi-Fi。", "Bonjour is unavailable. Port discovery works best on Wi-Fi."),
      };
}

/**
 * 共享域能不能用。**真写一笔再读回来**，不是看 API 在不在：
 * 接口在而写不进（存储满了、被限制）的话，配对记录就传不给别的脚本，
 * 那正是这个脚本存在的意义。
 */
export function checkSharedDomain(): Check {
  if (typeof Storage === "undefined") {
    return { label: tx("共享域", "Shared storage"), state: "fail", detail: tx("当前版本不支持共享存储。", "Shared storage is unavailable.") };
  }
  const probe = `${SHARED_KEYS.connection}.probe`;
  const token = `probe-${Date.now()}`;
  try {
    writeShared(probe, token);
    const back = readShared<string>(probe);
    removeShared(probe);
    return back === token
      ? { label: tx("共享域", "Shared storage"), state: "ok", detail: tx("共享设置可正常读写", "Shared settings are readable and writable.") }
      : { label: tx("共享域", "Shared storage"), state: "fail", detail: tx("共享设置写入后无法读取。", "Shared settings could not be read back.") };
  } catch {
    removeShared(probe);
    return { label: tx("共享域", "Shared storage"), state: "fail", detail: tx("共享存储读写失败。", "Shared storage check failed.") };
  }
}

/**
 * 权限。
 *
 * 「按脚本授权」没开的时候，`requestAccess` 会把要的都给回来；开了的话会弹窗问用户。
 * 两种情况都当成「给了就行」。
 */
export function checkAccess(granted: string[], permissions: readonly string[]): Check {
  const missing = permissions.filter(api => !granted.includes(api));
  return {
    label: tx("权限", "Permissions"),
    state: missing.length ? "fail" : "ok",
    detail: missing.length
      ? tx(`请授权 ${missing.join("、")}`, `Allow access to ${missing.join(", ")}`)
      : tx(`已授权 ${permissions.join("、")}`, `Granted: ${permissions.join(", ")}`),
  };
}

/** 开发者模式没开的话配对那一步会直接失败，但本地问不出来，只能提醒。 */
export function checkDeveloperMode(): Check {
  return {
    id: "developerMode",
    label: tx("开发者模式", "Developer Mode"),
    state: "unknown",
    detail: tx("需连接设备确认。配对前请在「设置 → 隐私与安全性」中开启开发者模式。", "Device connection required. Enable Developer Mode in Settings → Privacy & Security before pairing."),
  };
}
