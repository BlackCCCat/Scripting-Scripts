import { EnvironmentValuesReader, Script, Widget } from "scripting"
import { WidgetView } from "./components/WidgetView"
import { buildDashboardBundle } from "./data/dashboard"
import { loadMockSleepTrackerSnapshot } from "./data/mock"
import { loadCachedSleepTrackerSnapshot, refreshSleepTrackerSnapshot } from "./data/health"
import { loadSleepTrackerSettings } from "./data/settings"

const WIDGET_QUERY_DAYS = 60
const WIDGET_RELOAD_TIMES = [
  { hour: 5, minute: 30 },
  { hour: 7, minute: 30 },
  { hour: 9, minute: 30 },
  { hour: 12, minute: 30 },
  { hour: 18, minute: 30 },
]

function reloadDateAt(base: Date, hour: number, minute: number): Date {
  return new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate(),
    hour,
    minute,
  )
}

function nextReloadDate(now = new Date()): Date {
  for (const item of WIDGET_RELOAD_TIMES) {
    const candidate = reloadDateAt(now, item.hour, item.minute)
    if (candidate.getTime() > now.getTime() + 60 * 1000) {
      return candidate
    }
  }

  const tomorrow = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
  )
  const firstReload = WIDGET_RELOAD_TIMES[0]
  return reloadDateAt(tomorrow, firstReload.hour, firstReload.minute)
}

function reloadPolicy() {
  return {
    policy: "after" as const,
    date: nextReloadDate(),
  }
}

async function run() {
  const settings = loadSleepTrackerSettings()
  let snapshot
  if (settings.useMockData) {
    snapshot = loadMockSleepTrackerSnapshot()
  } else {
    try {
      snapshot = await refreshSleepTrackerSnapshot(WIDGET_QUERY_DAYS)
    } catch {
      snapshot = loadCachedSleepTrackerSnapshot()
    }
  }

  const dashboard = buildDashboardBundle(snapshot, settings, 30)
  const size = Widget.family === "systemLarge" || Widget.family === "systemExtraLarge"
    ? "large" : Widget.family === "systemMedium" ? "medium" : "small"
  const transparent = Widget.isTransparentMode || Widget.isBlurMode || Widget.isTransparentBackground
  const message = !snapshot && !settings.useMockData ? "请在 App 中授权 Apple 健康，稍后小组件会自动同步。" : undefined

  Widget.present(
    <EnvironmentValuesReader keys={["widgetRenderingMode", "showsWidgetContainerBackground"]}>
      {({ widgetRenderingMode, showsWidgetContainerBackground }) => (
        <WidgetView
          size={size}
          displayHeight={Widget.displaySize.height}
          settings={settings}
          dashboard={dashboard}
          emptyMessage={message}
          clear={transparent || widgetRenderingMode !== "fullColor" || !showsWidgetContainerBackground}
        />
      )}
    </EnvironmentValuesReader>,
    { reloadPolicy: reloadPolicy() },
  )
  Script.exit()
}

void run()
