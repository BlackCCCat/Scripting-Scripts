import { Widget } from "scripting"
import { getDashboardLanguage, localize, setLocalizationPreference } from "../utils/localization"
import type {
  QuotaSnapshot,
  SubscriptionAccount,
} from "../models/types"
import {
  loadDashboardSettings,
  loadStoredAccounts,
  loadStoredSnapshots,
} from "../utils/credential_store"
import {
  createDefaultDemoAccounts,
  generateDemoSnapshot,
} from "../utils/demo_mode"
import { getProviderMeta } from "../utils/providers_catalog"
import { formatNearestCodexResetExpiry } from "../utils/codex_reset_cards"
import { CODEX_RESET_CACHE_KEY } from "../services/codex_reset_feed"
import { ACTIVE_WALLET_KEY } from "../app_intents"
import {
  getWidgetRefreshMetadata,
  isWidgetCardReload,
  isWidgetRefreshing,
} from "../services/refresh_service"
import { effectiveWidgetStyle } from "../utils/widget_progress_style"
import { widgetCardLimit } from "./card_layout"
import { selectWidgetAccounts, widgetCardAccountIds } from "./account_selection"
import { buildWidgetMetric } from "./metric_data"
import { getWidgetStatusOrUpdateTime } from "./refresh_planner"
import {
  computeAccountOverallQuota,
  formatAccountTypeBadge,
  maskIdentity,
} from "../utils/theme"
import type {
  WidgetAccountData,
  WidgetQuotaItem,
  WidgetRenderData,
} from "./types"
import {
  formatWidgetCountdown,
  getAccountDisplayTitle,
  shortenQuotaWindowName,
} from "./utils"

/**
 * 判定一个额度项是否产生了实际消耗
 */
function hasQuotaConsumption(q: WidgetQuotaItem): boolean {
  if (q.isExhausted) return true
  if (q.usedPercentage !== undefined && q.usedPercentage > 0) return true
  if (q.remainingPercentage !== undefined && q.remainingPercentage < 100) return true
  if (
    q.totalCount !== undefined &&
    q.remainingCount !== undefined &&
    q.remainingCount < q.totalCount
  ) {
    return true
  }
  return false
}

/**
 * 当某个供应商配额项数量超过 5 个时：
 * 1. 至多展示 5 个，保证各种尺寸小组件的正常显示；
 * 2. 优先显示有消耗的进度条（有消耗排在最前，消耗比例更高更紧急的排在前面）；
 * 3. 0 消耗的候补项按原顺序补充，超出 5 个的多余项被安全截断。
 */
export function selectTopWidgetQuotas(
  quotas: WidgetQuotaItem[],
  maxCount = 5
): WidgetQuotaItem[] {
  if (quotas.length <= maxCount) {
    return quotas
  }

  const indexed = quotas.map((q, idx) => ({
    q,
    idx,
    consumed: hasQuotaConsumption(q),
    usedPct: q.usedPercentage ?? (q.isExhausted ? 100 : 0),
  }))

  indexed.sort((a, b) => {
    // 优先有消耗的进度条排在前面
    if (a.consumed !== b.consumed) {
      return a.consumed ? -1 : 1
    }
    // 都有消耗时，消耗比例更高（更紧急/有变动）的排在前面
    if (a.consumed && b.consumed) {
      if (b.usedPct !== a.usedPct) {
        return b.usedPct - a.usedPct
      }
    }
    // 平局或都无消耗时，保持原顺序
    return a.idx - b.idx
  })

  return indexed.slice(0, maxCount).map((item) => item.q)
}

/**
 * 转换单个账号快照为小组件结构
 */
export function buildWidgetAccountData(
  acc: SubscriptionAccount,
  snapshot: QuotaSnapshot | null,
  codexFeedCached?: any,
): WidgetAccountData {
  const meta = getProviderMeta(acc.provider)
  const isWallet =
    meta.routeCategory === "gateway" ||
    meta.id === "deepSeek" ||
    meta.id === "openAIAPI" ||
    meta.id === "moonshot" ||
    meta.id === "xaiAPI"

  let planName = snapshot?.providerPlanName || (isWallet ? "PayG" : "Active")
  if (acc.provider === "workBuddy") planName = "Free"
  if (acc.provider === "antigravity" && snapshot?.providerPlanName) {
    planName = formatAccountTypeBadge(acc.provider, snapshot.providerPlanName)
  }
  if (acc.provider === "codex" && snapshot?.providerPlanName) {
    if (/pro/i.test(snapshot.providerPlanName)) planName = "Pro"
    else if (/plus/i.test(snapshot.providerPlanName)) planName = "Plus"
  }

  const windows = snapshot?.windows ?? []

  const rawQuotas: WidgetQuotaItem[] = windows.map((w) => {
    let usedPct = w.usedPercentage ?? 0

    // 优先根据精确计数计算真实的已用比例，杜绝使用积分后百分比仍然显示 100% 的不同步问题
    if (
      w.exactCounts?.total !== undefined &&
      w.exactCounts.total > 0 &&
      w.exactCounts.remaining !== undefined
    ) {
      const remFrac = Math.min(1, Math.max(0, w.exactCounts.remaining / w.exactCounts.total))
      usedPct = Math.round((1 - remFrac) * 1000) / 10
    } else if (
      w.exactCounts?.total !== undefined &&
      w.exactCounts.total > 0 &&
      w.exactCounts.used !== undefined
    ) {
      usedPct = Math.round((w.exactCounts.used / w.exactCounts.total) * 1000) / 10
    } else if (
      w.totalCount !== undefined &&
      w.totalCount > 0 &&
      w.remainingCount !== undefined
    ) {
      const remFrac = Math.min(1, Math.max(0, w.remainingCount / w.totalCount))
      usedPct = Math.round((1 - remFrac) * 1000) / 10
    }

    if (w.isExhausted) usedPct = 100
    if (usedPct > 100) usedPct = 100
    if (usedPct < 0) usedPct = 0

    const isBalanceOnly =
      Boolean(w.wallet) ||
      w.spentAmount !== undefined ||
      w.unit === "Credits" ||
      (w.usedPercentage === undefined &&
        (w.remainingCount !== undefined || w.wallet?.total !== undefined))

    let remPct = Math.max(0, 100 - usedPct)
    const totalCount = w.totalCount ?? w.exactCounts?.total
    const remCount = w.remainingCount ?? w.exactCounts?.remaining
    if (totalCount !== undefined && remCount !== undefined && remCount < totalCount && remPct >= 99.5) {
      remPct = 99
    }
    if (remCount !== undefined && remCount > 0 && remPct <= 0.5) {
      remPct = 1
    }

    const name = localize(shortenQuotaWindowName(w.name, acc.provider))
    const resetCountdownText = formatWidgetCountdown(w.resetsAt)
    return {
      id: w.id,
      name,
      period: w.period,
      usedPercentage: usedPct,
      remainingPercentage: remPct,
      remainingCount: remCount ?? w.wallet?.total,
      totalCount: totalCount,
      unit: w.unit,
      isExhausted: !!w.isExhausted || usedPct >= 100,
      isUnlimited: !!w.isUnlimited,
      resetsAt: w.resetsAt,
      resetCountdownText,
      isBalanceOnly,
      metric: buildWidgetMetric(w, name, resetCountdownText),
    }
  })

  // Muse 额外额度独立于每周额度，但在小组件中使用同一套普通配额进度条。
  const additional = acc.provider === "muse" ? snapshot?.museAdditionalTokens : undefined
  const labelUsed = additional?.value.match(/^(\d+(?:\.\d+)?)%\s*used\b/i)
  const additionalRemaining = additional?.remainingPercentage ?? (
    labelUsed && Number(labelUsed[1]) <= 100
      ? 100 - Number(labelUsed[1])
      : undefined
  )
  if (additionalRemaining !== undefined && Number.isFinite(additionalRemaining)) {
    const remaining = Math.min(100, Math.max(0, additionalRemaining))
    rawQuotas.push({
      id: "muse.additionalTokens",
      name: localize("额外 Tokens"),
      usedPercentage: 100 - remaining,
      remainingPercentage: remaining,
      isExhausted: remaining <= 0,
      isUnlimited: false,
      metric: {
        id: "muse.additionalTokens",
        title: localize("额外 Tokens"),
        kind: "quota",
        percent: remaining,
        value: `${Math.round(remaining)}%`,
      },
    })
  }

  // 当供应商指标数量超过 5 个时，至多显示 5 个并优先展示有消耗的进度条
  const quotas = selectTopWidgetQuotas(rawQuotas, 5)

  // 遵循与主程序看板柱状图及卡片标题下方一致的全局整体额度统计口径
  const overall = computeAccountOverallQuota(snapshot ?? undefined)
  const overallUsed = overall.usedPercent

  let overallStatus: "normal" | "warning" | "exhausted" = "normal"
  if (overall.isExhausted || overallUsed >= 100) {
    overallStatus = "exhausted"
  } else if (overallUsed >= 60) {
    overallStatus = "warning"
  }

  // Codex 重置预告解析：仅在存在真实排程或预测概率时返回，绝不显示无意义的假占位
  let codexResetForecast: WidgetAccountData["codexResetForecast"] = undefined
  if (acc.provider === "codex" && codexFeedCached) {
    try {
      const dataNode = codexFeedCached.data || codexFeedCached
      const scheduled =
        dataNode.scheduledReset?.scheduledFor ||
        dataNode.scheduled_reset?.scheduled_for ||
        codexFeedCached.scheduledResetText ||
        codexFeedCached.scheduled_at
      const chance =
        dataNode.activeWatch?.resetChancePercent ??
        dataNode.active_watch?.reset_chance_percent ??
        codexFeedCached.forecastProbability
      const hasRealForecast =
        Boolean(scheduled) ||
        (chance !== null && chance !== undefined) ||
        Boolean(dataNode.activeWatch?.text)

      if (hasRealForecast) {
        const probText =
          chance !== null && chance !== undefined
            ? `预计重置率 ${chance}%`
            : dataNode.activeWatch?.text || undefined

        let schedText: string | undefined = undefined
        if (scheduled) {
          const schedMs = Date.parse(scheduled)
          if (!Number.isNaN(schedMs) && schedMs <= Date.now()) {
            schedText = "已重置"
          } else {
            schedText = formatWidgetCountdown(scheduled)
          }
        } else {
          schedText = dataNode.scheduledReset?.text || undefined
        }

        codexResetForecast = {
          scheduledText: schedText,
          probabilityText: probText,
          status: codexFeedCached.isResetActive ? "active" : "forecast",
        }
      }
    } catch {}
  }

  // 检查该账号刷新元数据与数据新鲜度
  const refreshMeta = getWidgetRefreshMetadata(acc.id)
  const statusInfo = getWidgetStatusOrUpdateTime({
    fetchedAtISO: snapshot?.collectedAt,
    metadata: refreshMeta,
    provider: acc.provider,
  })

  return {
    id: acc.id,
    provider: acc.provider,
    displayName: getAccountDisplayTitle(acc, snapshot),
    planName,
    identity: acc.id.startsWith("demo-")
      ? localize(snapshot?.accountIdentity)
      : snapshot?.accountIdentity,
    region: acc.region ?? snapshot?.region,
    isWallet,
    quotas,
    worstUsedPercentage: overallUsed,
    overallStatus,
    statusColor: overall.color,
    codexResetForecast,
    codexResetCardsCount: snapshot?.codexResetCards?.availableCount,
    codexResetCardExpiry: formatNearestCodexResetExpiry(snapshot?.codexResetCards),
    widgetParameter: acc.widgetParameter,
    updateStatusText: statusInfo.text,
    isUpdateWarning: statusInfo.isWarning,
  }
}

// 未点名的单配额账号沿用看板顺序，两两合并。
function mergeSingleQuotaAccounts(accounts: WidgetAccountData[], widgetPrivacyEnabled: boolean) {
  const providerGroups = new Map<string, WidgetAccountData[]>()
  for (const acc of accounts) {
    if (acc.provider === "muse" || acc.isWallet || acc.quotas.length !== 1) continue
    const group = providerGroups.get(acc.provider) ?? []
    group.push(acc)
    providerGroups.set(acc.provider, group)
  }

  const mergedBatchesByProvider = new Map<string, WidgetAccountData[]>()
  for (const [provider, group] of providerGroups) {
    if (group.length < 2) continue
    const batches: WidgetAccountData[] = []
    for (let i = 0; i < group.length; i += 2) {
      const a1 = group[i]
      const a2 = group[i + 1] as WidgetAccountData | undefined

      const formatQuota = (acc: WidgetAccountData): WidgetQuotaItem => {
        const rawId = acc.identity || acc.displayName
        const masked = widgetPrivacyEnabled ? maskIdentity(rawId) : rawId
        const origQuota = acc.quotas[0]
        return {
          ...origQuota,
          name: `${masked} · ${origQuota.name}`,
          metric: {
            ...origQuota.metric,
            id: `${acc.id}:${origQuota.metric.id}`,
            title: `${masked} · ${origQuota.metric.title}`,
          },
        }
      }

      const q1 = formatQuota(a1)
      const mergedQuotas: WidgetQuotaItem[] = [q1]
      let worstUsed = a1.worstUsedPercentage
      let statusColor = a1.statusColor

      if (a2) {
        const q2 = formatQuota(a2)
        mergedQuotas.push(q2)
        if (a2.worstUsedPercentage > worstUsed) {
          worstUsed = a2.worstUsedPercentage
          statusColor = a2.statusColor
        }
      }

      let overallStatus: "normal" | "warning" | "exhausted" = "normal"
      if (
        worstUsed >= 100 ||
        a1.overallStatus === "exhausted" ||
        a2?.overallStatus === "exhausted"
      ) {
        overallStatus = "exhausted"
      } else if (worstUsed >= 60) {
        overallStatus = "warning"
      }

      const isUpdateWarning = Boolean(a1.isUpdateWarning || a2?.isUpdateWarning)
      const updateStatusText = a1.isUpdateWarning
        ? a1.updateStatusText
        : a2?.isUpdateWarning
          ? a2.updateStatusText
          : a1.updateStatusText

      const batchItem: WidgetAccountData = {
        id: a1.id,
        mergedAccountIds: a2 ? [a1.id, a2.id] : undefined,
        provider: a1.provider,
        displayName: a1.displayName,
        planName: a1.planName,
        progressStyle: a1.progressStyle,
        identity: a1.identity,
        region: a1.region,
        isWallet: false,
        quotas: mergedQuotas,
        worstUsedPercentage: worstUsed,
        overallStatus,
        statusColor,
        updateStatusText,
        isUpdateWarning,
      }
      batches.push(batchItem)
    }
    mergedBatchesByProvider.set(provider, batches)
  }

  const result: WidgetAccountData[] = []
  const emittedProviders = new Set<string>()

  for (const acc of accounts) {
    if (mergedBatchesByProvider.has(acc.provider) && !acc.isWallet && acc.quotas.length === 1) {
      if (!emittedProviders.has(acc.provider)) {
        emittedProviders.add(acc.provider)
        const batches = mergedBatchesByProvider.get(acc.provider) || []
        result.push(...batches)
      }
    } else {
      result.push(acc)
    }
  }

  return result
}

export function widgetCards(accounts: WidgetAccountData[], parameter: string, family: string, privacy: boolean) {
  const merge = (items: WidgetAccountData[]) => mergeSingleQuotaAccounts(items, privacy)
  return parameter.trim() ? selectWidgetAccounts(accounts, parameter, family, merge) : merge(accounts)
}

/**
 * 读取小组件或菜单栏的卡片数据
 * @param forceDemo 是否强制使用演示数据（供小组件效果预览切换）
 * @param surface 菜单栏独立管理刷新状态，空列表也不回退到演示数据。
 */
export function loadWidgetRenderData(forceDemo?: boolean, surface: "widget" | "preview" | "menuBar" = "widget"): WidgetRenderData {
  const settings = loadDashboardSettings()
  setLocalizationPreference(settings.languagePreference)
  const useDemo = forceDemo ?? settings.isDemoMode
  const param = surface === "widget" ? (Widget.parameter || "").trim() : ""
  const hasWidgetParameter = Boolean(param)
  const widgetPrivacyEnabled = settings.widgetPrivacyEnabled ?? true
  const widgetQuotaAdaptTransparent = settings.widgetQuotaAdaptTransparent ?? false

  let accounts = useDemo ? [] : loadStoredAccounts()
  const snapshots: Record<string, QuotaSnapshot> = useDemo ? {} : loadStoredSnapshots()
  // 空白桌面组件和应用内预览可回退至示例，指定账号及菜单栏不补位。
  if (useDemo || (surface !== "menuBar" && !hasWidgetParameter && accounts.length === 0)) {
    accounts = createDefaultDemoAccounts()
    for (const acc of accounts) {
      snapshots[acc.id] = generateDemoSnapshot(acc.id, acc.provider, acc.region)
    }
  }

  // 读取可能存在的 Codex 缓存
  let codexCache: any = null
  try {
    const raw = Storage.get<string>(CODEX_RESET_CACHE_KEY)
    if (raw) codexCache = JSON.parse(raw)
  } catch {}

  let accountDataList = accounts.map(acc =>
    buildWidgetAccountData(acc, snapshots[acc.id] ?? null, codexCache)
  )

  // 预览先保留独立账号，输入参数后再与桌面共用选卡逻辑。
  if (surface !== "preview") {
    accountDataList = widgetCards(accountDataList, param, surface === "widget" ? Widget.family : "", widgetPrivacyEnabled)
  }
  if (!param) {
    // 先将用户选中的钱包置顶，再按桌面组件的实际容量选卡。
    let activeWalletId: string | null = null
    try {
      activeWalletId = Storage.get<string>(ACTIVE_WALLET_KEY)
    } catch {}

    if (activeWalletId) {
      const idx = accountDataList.findIndex((a) => a.id === activeWalletId)
      if (idx !== -1) {
        const [item] = accountDataList.splice(idx, 1)
        accountDataList.unshift(item)
      }
    }
    if (surface === "widget") {
      accountDataList = accountDataList.slice(0, widgetCardLimit(Widget.family, 0))
    }
  }

  if (surface === "widget" && isWidgetCardReload()) {
    for (const card of accountDataList) {
      if (widgetCardAccountIds(card).some(isWidgetRefreshing)) {
        card.updateStatusText = "正在刷新..."
        card.isUpdateWarning = false
      }
    }
  }

  let latestCollectedAt: string | undefined = undefined
  for (const acc of surface === "menuBar" ? accounts : accountDataList) {
    const snap = snapshots[acc.id]
    if (snap?.collectedAt) {
      if (!latestCollectedAt || snap.collectedAt > latestCollectedAt) {
        latestCollectedAt = snap.collectedAt
      }
    }
  }

  const lastUpdatedAt = new Date(latestCollectedAt ?? Date.now()).toLocaleTimeString(
    getDashboardLanguage(), { hour: "2-digit", minute: "2-digit" }
  )

  return {
    accounts: accountDataList.map((account) => ({ ...account, progressStyle: effectiveWidgetStyle(settings, account.provider) })),
    totalAccountsCount: accounts.length,
    lastUpdatedAt,
    isUpdateWarning: accountDataList.some(a => a.isUpdateWarning),
    isDemoMode: useDemo,
    widgetPrivacyEnabled,
    widgetQuotaAdaptTransparent,
    hasWidgetParameter,
  }
}
