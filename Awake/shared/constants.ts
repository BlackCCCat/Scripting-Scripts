export const DURATIONS = [30, 60, 120, 240, 0]
export const REFRESH_INTERVAL = 60000
export const MENU_REFRESH_INTERVAL = 30000
export const LOW_BATTERY_THRESHOLD = 15
export const states: Record<string, string> = {
  running: '已安装 · 运行中',
  missing: '未安装',
  partial: '安装不完整',
  stopped: '已安装 · 服务未运行',
  denied: '已安装 · 无控制权限',
}
