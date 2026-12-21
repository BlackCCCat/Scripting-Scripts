import type { Color } from "scripting"
import type {
  ProviderId,
  QuotaPeriod,
  WalletBalance,
  WidgetProgressStyle,
} from "../models/types"

export type WidgetMetricDetail = { label: string; value: string }

export type WidgetMetric = {
  id: string
  title: string
  value: string
  countdown?: string
  currency?: string
  details?: WidgetMetricDetail[]
} & (
  | { kind: "quota"; percent: number; count?: string }
  | { kind: "balance" | "count" | "spend" | "unlimited" | "unavailable" }
)

export type WidgetQuotaItem = {
  id: string
  name: string
  period?: QuotaPeriod
  usedPercentage: number
  remainingPercentage: number
  remainingCount?: number
  totalCount?: number
  unit?: string
  isExhausted: boolean
  isUnlimited: boolean
  resetsAt?: string // ISO 8601
  resetCountdownText?: string
  isBalanceOnly?: boolean
  metric: WidgetMetric
}

export type WidgetAccountData = {
  id: string
  /** Source accounts when two single-quota accounts share a card. */
  mergedAccountIds?: [string, string]
  provider: ProviderId
  displayName: string
  planName: string
  identity?: string
  region?: string
  isWallet: boolean
  wallet?: WalletBalance
  quotas: WidgetQuotaItem[]
  progressStyle?: WidgetProgressStyle
  worstUsedPercentage: number
  overallStatus: "normal" | "warning" | "exhausted"
  statusColor?: Color
  earliestResetCountdown?: string
  codexResetForecast?: {
    scheduledText?: string
    probabilityText?: string
    status: "active" | "forecast" | "normal"
  }
  codexResetCardsCount?: number
  codexResetCardExpiry?: string
  widgetOrder?: number
  updateStatusText?: string
  isUpdateWarning?: boolean
}

export type WidgetViewData = {
  accounts: WidgetAccountData[]
  lastUpdatedAt?: string
  widgetQuotaAdaptTransparent?: boolean
  widgetConnectionAdaptTransparent?: boolean
}

export type WidgetRenderData = WidgetViewData & {
  totalAccountsCount: number
  totalWalletUSD: number
  totalWalletCNY: number
  hasCodexForecast: boolean
  lastUpdatedAt: string
  updateStatusText?: string
  isUpdateWarning?: boolean
  isDemoMode: boolean
  widgetPrivacyEnabled?: boolean
  parameterTokensCount: number
}
