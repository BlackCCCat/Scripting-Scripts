import { tr } from "../core/i18n";
// 仅展示系统当前网络。是否需要配对、如何连接由 Loopback 判断。
export type LinkKind = "wifi" | "cellular" | "wired" | "offline" | "unknown";

export function classifyLink(state: Device.NetworkState | null | undefined): LinkKind {
  if (!state) return "unknown";
  if (state.status === "unsatisfied") return "offline";
  const interfaces = Array.isArray(state.interfaces) ? state.interfaces : [];
  // 两个接口都在时优先显示 Wi-Fi。
  if (interfaces.includes("wifi")) return "wifi";
  if (interfaces.includes("wiredEthernet")) return "wired";
  if (interfaces.includes("cellular")) return "cellular";
  return state.status === "satisfied" ? "unknown" : "offline";
}

export const LINK_LABEL: Record<LinkKind, string> = {
  wifi: "Wi‑Fi",
  get cellular() { return tr("蜂窝数据") },
  get wired() { return tr("有线") },
  get offline() { return tr("没有网络") },
  get unknown() { return tr("未知") },
};

/**
 * 订阅链路变化。回调会先收到一次当前状态，之后只在变化时来。
 * 返回取消订阅的函数，直接交给 useEffect 当清理。
 */
export function watchLink(onChange: (link: LinkKind) => void): () => void {
  const listener = (state: Device.NetworkState) => onChange(classifyLink(state));
  Device.addNetworkChangeListener(listener);
  return () => Device.removeNetworkChangeListener(listener);
}
