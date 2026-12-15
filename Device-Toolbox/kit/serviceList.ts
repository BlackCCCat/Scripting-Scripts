import { tr } from "../core/i18n";
// 设备在 RSD 握手时报上来的服务表：它到底开放了哪些能力。
//
// 这份目录只做一件事：把服务名翻译成人话，并标出本脚本用没用上。
// **不认识的原样列出来**——名字和端口都是设备给的事实，编一个说法反而误导。
//
// 名字后缀 `.shim.remote` 是 iOS 17 起 RSD 通道的叫法，和老的 lockdown 服务同名同义；
// 这里按去掉后缀之后的名字匹配，两种写法都认。

/** 本脚本真正连过的服务，以及用在哪。 */
export const USED: Record<string, string> = {
  get "com.apple.mobile.lockdown.remote.trusted"() { return tr("设备信息：型号、系统、存储、序列号") },
  get "com.apple.mobile.diagnostics_relay"() { return tr("电池健康、硬件树（IORegistry）、重启 / 关机") },
  get "com.apple.springboardservices"() { return tr("主屏布局、App 图标、壁纸") },
  get "com.apple.mobile.installation_proxy"() { return tr("App 列表、占用空间、卸载") },
  get "com.apple.misagent"() { return tr("描述文件：签名到期") },
  get "com.apple.mobile.mobile_image_mounter"() { return tr("开发者镜像检查与挂载") },
  get "com.apple.mobile.notification_proxy"() { return tr("系统事件探针") },
  get "com.apple.mobile.MCInstall"() { return tr("配置描述文件：VPN、Wi-Fi、证书那一类（和签名用的描述文件是两回事）") },
  get "com.apple.mobile.house_arrest"() { return tr("单个 App 的沙盒容器") },
  get "com.apple.afc"() { return tr("「文件」App 里那块共享媒体目录") },
  get "com.apple.crashreportcopymobile"() { return tr("崩溃日志") },
  get "com.apple.crashreportmover"() { return tr("把崩溃日志挪到可取的位置") },
  get "com.apple.os_trace_relay"() { return tr("系统日志（os_log）") },
  get "com.apple.syslog_relay"() { return tr("老式 syslog 文本日志") },
  get "com.apple.coredevice.appservice"() { return tr("CoreDevice：应用与进程") },
  get "com.apple.coredevice.deviceinfo"() { return tr("CoreDevice：设备信息") },
  get "com.apple.instruments.dtservicehub"() { return tr("实时性能：CPU、内存、进程") },
};

/**
 * 认识但没用上的。写清楚「是干什么的」，不写「能不能做」——
 * 能不能做要看设备给不给、以及该不该做，那是另一回事。
 */
export const KNOWN: Record<string, string> = {
  get "com.apple.mobile.heartbeat"() { return tr("心跳。Xcode 连着时靠它维持会话") },
  get "com.apple.mobile.assertion_agent"() { return tr("防休眠断言，调试时让设备别睡") },
  get "com.apple.pcapd"() { return tr("网络抓包") },
  get "com.apple.mobilebackup2"() { return tr("完整备份与恢复") },
  get "com.apple.mobilesync"() { return tr("通讯录日历那套同步") },
  get "com.apple.mobile.screenshotr"() { return tr("给设备屏幕截图") },
  get "com.apple.companion_proxy"() { return tr("配对的 Apple Watch") },
  get "com.apple.mobileactivationd"() { return tr("激活状态") },
  get "com.apple.webinspector"() { return tr("Safari 网页调试") },
  get "com.apple.atc"() { return tr("iTunes 媒体同步") },
  get "com.apple.streaming_zip_conduit"() { return tr("边传边装 ipa") },
  get "com.apple.mobile.insecure_notification_proxy"() { return tr("不需要信任关系的通知代理") },
  get "com.apple.dt.testmanagerd.remote"() { return tr("跑 XCTest") },
  get "com.apple.dt.remoteFetchSymbols"() { return tr("取设备上的符号文件") },
  get "com.apple.dt.simulatelocation"() { return tr("模拟定位（WLOC 走的就是这条）") },
  get "com.apple.internal.dt.remote.debugproxy"() { return tr("debugserver，调试器附加进程") },
  get "com.apple.gputools.remote.agent"() { return tr("GPU 抓帧") },
  get "com.apple.bluetooth.BTPacketLogger"() { return tr("蓝牙抓包") },
  get "com.apple.accessibility.axAuditDaemon.remoteserver"() { return tr("辅助功能审计") },
  get "com.apple.iosdiagnostics.relay"() { return tr("诊断数据上报") },
  get "com.apple.coredevice.diagnosticsservice"() { return tr("CoreDevice：诊断") },
  get "com.apple.coredevice.featureflagsservice"() { return tr("CoreDevice：功能开关") },
  get "com.apple.coredevice.fileservice.control"() { return tr("CoreDevice：文件传输控制") },
  get "com.apple.coredevice.openstdiosocket"() { return tr("CoreDevice：进程的标准输入输出") },
  get "com.apple.remote.installcoordination_proxy"() { return tr("安装协调") },
  get "com.apple.RemoteDebug.remoteautomationd"() { return tr("远程自动化") },
  get "com.apple.dt.fetchsymbols"() { return tr("取符号（老接口）") },
};

export type ServiceKind = "used" | "known" | "unknown";

export interface ServiceRow {
  /** 设备报上来的原样名字。 */
  name: string;
  port: number;
  kind: ServiceKind;
  /** 用在哪 / 是干什么的。不认识时是空串。 */
  detail: string;
}

/** 去掉 RSD 的 `.shim.remote` 后缀，拿到和老 lockdown 服务一致的名字。 */
export function baseName(name: string): string {
  return name.endsWith(".shim.remote") ? name.slice(0, -".shim.remote".length) : name;
}

export function classify(name: string): { kind: ServiceKind; detail: string } {
  const base = baseName(name);
  // 完整名优先：lockdown.remote.trusted 这种本身就不带 shim 后缀
  const used = USED[name] ?? USED[base];
  if (used) return { kind: "used", detail: used };
  const known = KNOWN[name] ?? KNOWN[base];
  if (known) return { kind: "known", detail: known };
  return { kind: "unknown", detail: "" };
}

/** 整理成能直接渲染的行，按名字排。 */
export function describeServices(services: Map<string, number>): ServiceRow[] {
  return [...services.entries()]
    .map(([name, port]) => ({ name, port, ...classify(name) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export const KIND_TITLE: Record<ServiceKind, string> = {
  get used() { return tr("已经用上的") },
  get known() { return tr("认识，但本脚本没用") },
  get unknown() { return tr("没见过的") },
};

/** 复制出去的那份文本。带端口，方便对着查。 */
export function listText(rows: ServiceRow[]): string {
  const lines = [tr("设备提供的服务，共 {0} 个", rows.length), ""];
  for (const kind of ["used", "known", "unknown"] as ServiceKind[]) {
    const group = rows.filter((row) => row.kind === kind);
    if (group.length === 0) continue;
    lines.push(tr("【{0}】{1} 个", KIND_TITLE[kind], group.length));
    for (const row of group) {
      lines.push(`  ${row.name}  :${row.port}${row.detail ? `  —— ${row.detail}` : ""}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
