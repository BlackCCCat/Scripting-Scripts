/**
 * 远距离防回弹代理规则（移植自上游 CredentialStore.swift 的 ProxyRuleFormat）
 *
 * 只屏蔽 gs-loc.apple.com 与 gs-loc-cn.apple.com（Wi-Fi / 基站辅助定位校验），
 * 刻意不碰 ls.apple.com，避免 Apple 地图底图、搜索与路线规划失效。
 */
export type ProxyRuleFormat = "surge" | "shadowrocket" | "loon" | "clash";

export const PROXY_RULE_FORMATS: {
  id: ProxyRuleFormat;
  title: string;
  extension: string;
}[] = [
  { id: "surge", title: "Surge (.sgmodule)", extension: "sgmodule" },
  { id: "shadowrocket", title: "Shadowrocket (.module)", extension: "module" },
  { id: "loon", title: "Loon (.plugin)", extension: "plugin" },
  { id: "clash", title: "Clash / Quantumult X", extension: "txt" },
];

const MODULE_BODY = `#!name=Reloc Anti-Snapback
#!desc=Block Apple Wi-Fi/Cell location verification domains (gs-loc) to stabilize long-distance virtual GPS without breaking Apple Maps.

[Rule]
DOMAIN,gs-loc.apple.com,REJECT
DOMAIN,gs-loc-cn.apple.com,REJECT
`;

const CLASH_BODY = `# Reloc Anti-Snapback (Safe Subset - preserves Apple Maps)
# Clash / Stash / Mihomo:
- DOMAIN,gs-loc.apple.com,REJECT
- DOMAIN,gs-loc-cn.apple.com,REJECT

# Quantumult X:
host, gs-loc.apple.com, reject
host, gs-loc-cn.apple.com, reject
`;

export function proxyRuleContent(format: ProxyRuleFormat): string {
  return format === "clash" ? CLASH_BODY : MODULE_BODY;
}

export function proxyRuleFileName(format: ProxyRuleFormat): string {
  const ext = PROXY_RULE_FORMATS.find((f) => f.id === format)?.extension ?? "txt";
  return `Reloc_AntiSnapback.${ext}`;
}
