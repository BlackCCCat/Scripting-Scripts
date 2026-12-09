import type { QuotaWindow } from "../models/types"
import { localize } from "../utils/localization"
import { formatAmountNumber, formatMoney, formatRelativeCountdown, formatWalletAmount } from "../utils/quota_formatting"
import type { WidgetAccountData, WidgetMetric, WidgetMetricDetail } from "./types"

const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)

export type WidgetCurrencyMetric = WidgetMetric & { kind: "balance" | "spend"; currency: string }

function isCurrencyMetric(metric: WidgetMetric): metric is WidgetCurrencyMetric {
  return (metric.kind === "balance" || metric.kind === "spend") && Boolean(metric.currency)
}

function currencyLabel(currency: string) {
  return currency.trim().toUpperCase() || "USD"
}

export function buildWidgetMetric(
  window: QuotaWindow,
  shortTitle: string,
  countdown?: string,
): WidgetMetric {
  const { wallet, spentAmount, exactCounts, unit } = window
  const rawTitle = window.name.trim()
  const title = rawTitle ? localize(rawTitle) : shortTitle
  const resetSemantics = window.resetSemantics ?? (window.expiresAt && !window.resetsAt ? "nonResettingAllowance" : undefined)
  const time = resetSemantics && resetSemantics !== "resets"
    ? formatRelativeCountdown(resetSemantics === "nonResettingAllowance"
      ? window.expiresAt ?? window.resetsAt
      : window.resetsAt, resetSemantics)
    : countdown
  const common = { id: window.id, countdown: time ? localize(time) : undefined }
  if (wallet && isFiniteNumber(wallet.total)) {
    const details: WidgetMetricDetail[] = []
    if (isFiniteNumber(wallet.toppedUp)) {
      details.push({ label: localize("充值"), value: formatWalletAmount(wallet.toppedUp, wallet) })
    }
    if (isFiniteNumber(wallet.granted)) {
      details.push({ label: localize("赠金"), value: formatWalletAmount(wallet.granted, wallet) })
    }
    return {
      ...common,
      kind: "balance",
      title: unit === "Credits" ? localize("Credits余额") : title,
      value: formatWalletAmount(wallet.total, wallet),
      currency: wallet.isMonetary ? currencyLabel(wallet.currency) : undefined,
      details,
    }
  }
  if (isFiniteNumber(spentAmount)) {
    const currency = currencyLabel(unit ?? "USD")
    return { ...common, kind: "spend", title, currency, value: formatMoney(spentAmount, currency) }
  }
  if (window.isUnlimited) {
    return { ...common, kind: "unlimited", title, value: localize("无限额") }
  }
  const exactTotal = exactCounts?.total
  const exactRemaining = exactCounts?.remaining
  const reportedRemaining = window.remainingCount
  const reportedTotal = window.totalCount
  const hasExactTotal = isFiniteNumber(exactTotal) && exactTotal > 0
  const hasReportedCounts = isFiniteNumber(reportedTotal) && reportedTotal > 0 && isFiniteNumber(reportedRemaining)
  const remaining = isFiniteNumber(exactRemaining) ? exactRemaining
    : hasExactTotal && isFiniteNumber(exactCounts?.used) ? exactTotal - exactCounts.used
    : reportedRemaining
  const total = hasExactTotal && isFiniteNumber(remaining) && (isFiniteNumber(exactRemaining) || isFiniteNumber(exactCounts?.used))
    ? exactTotal
    : hasReportedCounts ? reportedTotal : undefined
  const ratio = total !== undefined && isFiniteNumber(remaining) ? remaining / total
    : isFiniteNumber(window.usedPercentage) ? 1 - window.usedPercentage / 100
    : undefined
  const displayUnit = unit ? localize(unit) : ""
  if (!wallet && unit !== "Credits" && (ratio !== undefined || (window.isExhausted && remaining === undefined))) {
    const percent = window.isExhausted ? 0 : Math.max(0, Math.min(100, (ratio ?? 0) * 100))
    const rounded = percent > 0 && percent < 100 ? Math.max(1, Math.min(99, Math.round(percent))) : percent
    const quotaTitle = /^(周度窗口|周额度|每周额度|每周配额|Weekly Allowance|Weekly Quota)$/i.test(rawTitle)
      ? localize("每周额度")
      : shortTitle || title
    return {
      ...common,
      kind: "quota",
      title: quotaTitle,
      value: `${rounded}%`,
      percent,
      count: total !== undefined && isFiniteNumber(remaining) && unit !== "%" && (Boolean(unit) || total !== 100)
        ? `${formatAmountNumber(remaining)} / ${formatAmountNumber(total)}${displayUnit ? ` ${displayUnit}` : ""}`
        : undefined,
    }
  }
  if (isFiniteNumber(remaining)) {
    return {
      ...common,
      kind: unit === "Credits" ? "balance" : "count",
      title,
      value: `${formatAmountNumber(remaining)}${displayUnit ? ` ${displayUnit}` : ""}`,
    }
  }
  return { ...common, kind: "unavailable", title, value: localize("暂无配额数据") }
}

export function getWidgetMetricLayout(account: WidgetAccountData) {
  const metrics = account.quotas.map(({ metric }) => metric)
  const currencyMetrics = metrics.length > 0 && metrics.every(isCurrencyMetric) ? metrics : undefined
  if (metrics.length <= 1) return { metrics, currencyMetrics, primary: metrics[0], supplemental: [] }
  const quotas = metrics.filter(({ kind }) => kind === "quota")
  const balances = metrics.filter(({ kind }) => kind === "balance")
  if (quotas.length === 1 && balances.length === metrics.length - 1 && balances.length <= 2) {
    return { metrics, currencyMetrics, primary: quotas[0], supplemental: balances }
  }
  return { metrics, currencyMetrics, primary: undefined, supplemental: [] }
}
