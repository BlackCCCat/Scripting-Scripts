// WLOC 常量定义
import type { Color } from "scripting";
import type {
  AppSettings,
  CardStatusMode,
  CardTitleMode,
  IslandIconMode,
  IslandTextMode,
  MapLayerId,
  MenuCorner,
} from "./types";

/** 默认地图缩放跨度 */
export const DEFAULT_SPAN = {
  latitudeDelta: 0.02,
  longitudeDelta: 0.02,
};

/** 新安装或恢复默认时开启 5 米 GPS 漂移。 */
export const DEFAULT_JITTER_RADIUS = 5;

/** GPS 漂移半径可选档位（米） */
export const JITTER_OPTIONS = [0, 3, 5, 10];

/** 默认应用设置 */
export const DEFAULT_SETTINGS: AppSettings = {
  cardTitle: "place",
  cardCustomTitle: "",
  restoreTint: "systemRed",
  islandTint: "systemGreen",
  islandIcon: "mode",
  islandEmoji: "📍",
  // 计时宽度固定、收起态那六十来点永远排得下；其余文字都可能被截断。
  // 只影响新装——已保存的设置按 storage 里的合并规则保留原值。
  islandText: "elapsed",
  cardStatus: "auto",
  cardCustomStatus: "",
  islandCustomText: "",
  menuCorner: "topLeft",
  // 标准图层有地名和路名。卫星图好看但没字，第一眼认不出自己在哪——
  // 用户反馈过「看这地图我都不知道我在哪里」。想要卫星图的在设置里改。
  defaultLayer: "standard",
  jitterRadius: DEFAULT_JITTER_RADIUS,
  keepAlive: true,
  globalSearchEndpoint: "",
};

/** 全球搜索的 Worker 源码与部署说明。 */
export const WORKER_SOURCE_URL = "https://github.com/ios151/wloc";

/** 锁屏卡片大标题可选项。 */
export const CARD_STATUS_OPTIONS: { id: CardStatusMode; label: string; detail: string }[] = [
  { id: "auto", label: "跟着状态", detail: "位置模拟中 / 步行中 / 已暂停" },
  { id: "custom", label: "自定义文本", detail: "固定显示一句话，可以放 Emoji" },
];

export const CARD_TITLE_OPTIONS: { id: CardTitleMode; label: string; detail: string }[] = [
  { id: "place", label: "地点名", detail: "查不到地名时退回坐标" },
  { id: "coord", label: "坐标", detail: "始终显示经纬度" },
  { id: "custom", label: "自定义文本", detail: "用下面填的内容，可以放 Emoji" },
];

/** 灵动岛主色可选项。用关键字色，深浅模式会自动跟随。 */
export const ISLAND_TINT_OPTIONS: { id: Color; label: string }[] = [
  { id: "systemGreen", label: "绿" },
  { id: "systemBlue", label: "蓝" },
  { id: "systemIndigo", label: "靛" },
  { id: "systemPurple", label: "紫" },
  { id: "systemPink", label: "粉" },
  { id: "systemRed", label: "红" },
  { id: "systemOrange", label: "橙" },
  { id: "systemYellow", label: "黄" },
  { id: "systemTeal", label: "青" },
  { id: "label", label: "随系统" },
];

/** 灵动岛图标可选项。 */
export const ISLAND_ICON_OPTIONS: { id: IslandIconMode; label: string; detail: string }[] = [
  { id: "mode", label: "跟随移动方式", detail: "步行、跑步、骑行、驾车各用各的图标" },
  { id: "fixed", label: "定位箭头", detail: "始终用同一个箭头" },
  { id: "emoji", label: "自定义 Emoji", detail: "用下面填的字符，什么都行" },
  { id: "none", label: "不显示", detail: "只留文字" },
];

/** 灵动岛文字可选项。 */
export const ISLAND_TEXT_OPTIONS: { id: IslandTextMode; label: string; detail: string }[] = [
  { id: "elapsed", label: "计时", detail: "已持续多久，由系统自己走" },
  { id: "status", label: "状态", detail: "模拟中 / 移动中 / 已暂停" },
  { id: "place", label: "地点名", detail: "查不到地名时退回坐标" },
  { id: "coordinate", label: "坐标", detail: "纬度, 经度" },
  { id: "speed", label: "速度", detail: "定点模拟时不显示" },
  { id: "progress", label: "路线进度", detail: "百分比，非路线模式不显示" },
  { id: "custom", label: "自定义文本", detail: "用下面填的内容，可以放 Emoji" },
  { id: "none", label: "不显示", detail: "只留图标" },
];

/**
 * 菜单位置可选项。
 *
 * 没有右上角：那是 MapKit 自带控件（定位、3D、指南针）的固定位置，
 * Scripting 的 `controls` 没给放置位置的参数，那三个挪不动。
 *
 * 摇杆会自动躲去另一个底角，所以底部两个角都能选。
 */
export const MENU_CORNER_OPTIONS: {
  id: MenuCorner;
  label: string;
  systemImage: string;
  detail: string;
}[] = [
  {
    id: "topLeft",
    label: "左上角",
    systemImage: "arrow.up.left",
    detail: "展开后向右、向下铺开。摇杆在左下角。",
  },
  {
    id: "bottomLeft",
    label: "左下角",
    systemImage: "arrow.down.left",
    detail: "左手拇指最好够。展开后向右、向上铺开，摇杆让到右下角。",
  },
  {
    id: "bottomRight",
    label: "右下角",
    systemImage: "arrow.down.right",
    detail: "右手拇指最好够。展开后向左、向上铺开，摇杆留在左下角。",
  },
];

/** Storage 持久化键 */
export const STORAGE_KEYS = {
  favorites: "wloc_favorites",
  history: "wloc_history",
  settings: "wloc_settings",
  activeCache: "wloc_active_cache",
  recovery: "wloc_session_recovery",
  /*
    卡片上的恢复按钮与主脚本之间传话用，见 utils/storage.ts。

    只剩一个 session ID。以前这里有三个键（心跳 / 请求 / 回执）——那是拿 Storage
    当信箱、两头轮询的做法，现在交给 `ScriptSession` 了。旧键不必迁移也不必
    清理：没有代码再读它们，下次装新版就是多三个没人管的值。
  */
  sessionID: "wloc_session_id",
} as const;

/** 地图图层可选项（id → 显示名） */
export const MAP_LAYER_OPTIONS: { id: MapLayerId; label: string }[] = [
  { id: "standard", label: "标准" },
  { id: "imagery", label: "卫星" },
  { id: "hybrid", label: "混合" },
];

/** 判断坐标是否处于中国大陆范围（用于 GCJ-02 偏移判断） */
export function isInsideChina(lng: number, lat: number): boolean {
  return lng >= 72.004 && lng <= 137.8347 && lat >= 0.8293 && lat <= 55.8271;
}
