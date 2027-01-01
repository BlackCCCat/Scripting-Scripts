import { Script, Widget } from "scripting"
import "./app_intents"
import { loadWidgetRenderData, WidgetRootView } from "./widgets"
import {
  loadDashboardSettings,
  loadStoredSnapshots,
} from "./utils/credential_store"
import {
  getWidgetRefreshMetadata,
  isWidgetCardReload,
  refreshWidgetAutomatically,
} from "./services/refresh_service"
import { widgetCardAccountIds } from "./widgets/account_selection"
import { isWidgetAccountDue, resolveWidgetReloadPolicy } from "./widgets/refresh_planner"

// 合并卡的两个账号分别判断过期和退避。没有新请求时，调度直接复用这份数据。
function readTargets(data: ReturnType<typeof loadWidgetRenderData>) {
  const snapshots = loadStoredSnapshots()
  return data.accounts.flatMap(card => widgetCardAccountIds(card).map(id => ({
    id,
    provider: card.provider,
    snapshot: snapshots[id],
    meta: getWidgetRefreshMetadata(id),
  })))
}

async function refreshStaleAccounts(targets: ReturnType<typeof readTargets>, now: number) {
  const concurrency = 3
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<void>(resolve => {
    timer = setTimeout(() => {
      timer = undefined
      resolve()
    }, 8500)
  })
  try {
    // 超时后不再启动下一批，已完成的请求仍可用于本次展示。
    for (let i = 0; i < targets.length && timer !== undefined; i += concurrency) {
      const batch = targets.slice(i, i + concurrency).map(({ id, snapshot }) =>
        refreshWidgetAutomatically(id, now, snapshot?.collectedAt)
      )
      await Promise.race([Promise.allSettled(batch), timeout])
    }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function run() {
  try {
    let data = loadWidgetRenderData()
    let targets = readTargets(data)
    const intervalMinutes = loadDashboardSettings().widgetRefreshIntervalMinutes ?? 30

    if (!data.isDemoMode && intervalMinutes > 0 && targets.length && !isWidgetCardReload()) {
      const now = Date.now()
      const staleThresholdMs = Math.min(3, intervalMinutes) * 60_000
      const stale = targets.filter(({ provider, snapshot, meta }) =>
        isWidgetAccountDue(provider, meta, snapshot?.collectedAt, now, staleThresholdMs)
      )
      if (stale.length) {
        await refreshStaleAccounts(stale, now)
        data = loadWidgetRenderData()
        targets = readTargets(data)
      }
    }

    const reloadPolicy = resolveWidgetReloadPolicy({
      snapshots: targets.map(t => t.snapshot).filter(Boolean),
      metadataList: targets.map(t => t.meta),
      providers: targets.map(t => t.provider),
      reloadMinutes: intervalMinutes,
      now: Date.now(),
    })

    Widget.present(<WidgetRootView data={data} />, { reloadPolicy })
  } catch (err) {
    console.warn("[AI Dashboard Widget] Render error:", err)
  }
  Script.exit()
}

void run()
