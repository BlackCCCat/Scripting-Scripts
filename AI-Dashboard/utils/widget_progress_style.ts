import type { DashboardSettings, ProviderId, WidgetProgressStyle } from "../models/types"

export type { WidgetProgressStyle } from "../models/types"

export const widgetProgressStyles = {
  auto: "自动",
  capsule: "胶囊",
  segmented: "分段",
  needle: "指针",
  pulse: "脉冲",
} as const satisfies Record<WidgetProgressStyle, string>
export type WidgetBarStyle = Exclude<WidgetProgressStyle, "auto">
export type WidgetStyleScope = "global" | ProviderId
export type WidgetStyleSelection = WidgetProgressStyle | "inherit"
export type WidgetProgressPreferences = Pick<DashboardSettings, "widgetProgressStyle" | "widgetProviderProgressStyles">

export function isWidgetProgressStyle(value: unknown): value is WidgetProgressStyle {
  return typeof value === "string" && Object.hasOwn(widgetProgressStyles, value)
}

export function normalizeWidgetProviderStyles(value: unknown): Partial<Record<ProviderId, WidgetProgressStyle>> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).filter(([, style]) => isWidgetProgressStyle(style)))
}

export function widgetStyleSelection(prefs: WidgetProgressPreferences, scope: WidgetStyleScope): WidgetStyleSelection {
  if (scope === "global") return prefs.widgetProgressStyle
  return prefs.widgetProviderProgressStyles?.[scope] ?? "inherit"
}

export function effectiveWidgetStyle(prefs: WidgetProgressPreferences, provider: ProviderId): WidgetProgressStyle {
  return prefs.widgetProviderProgressStyles?.[provider] ?? prefs.widgetProgressStyle
}

export function changeWidgetStyle<T extends WidgetProgressPreferences>(
  prefs: T, scope: WidgetStyleScope, choice: WidgetStyleSelection,
): T {
  if (choice === widgetStyleSelection(prefs, scope)) return prefs
  if (scope === "global") return choice === "inherit" ? prefs : { ...prefs, widgetProgressStyle: choice }
  const styles = { ...prefs.widgetProviderProgressStyles }
  if (choice === "inherit") delete styles[scope]
  else styles[scope] = choice
  return { ...prefs, widgetProviderProgressStyles: styles }
}

export function widgetBarStyle(style: WidgetProgressStyle | undefined): WidgetBarStyle {
  return style && style !== "auto" ? style : "capsule"
}
