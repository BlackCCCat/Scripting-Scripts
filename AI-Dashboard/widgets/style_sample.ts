import type { ProviderId } from "../models/types"
import { localize } from "../utils/localization"
import { getProviderMeta } from "../utils/providers_catalog"
import { buildWidgetMetric } from "./metric_data"
import type { WidgetAccountData, WidgetQuotaItem } from "./types"

export function makeWidgetStyleSample(provider: ProviderId): WidgetAccountData {
  const title = localize("每周额度")
  const resetCountdownText = "6天后重置"
  const quota: WidgetQuotaItem = {
    id: "sample.quota",
    name: title,
    usedPercentage: 28,
    remainingPercentage: 72,
    isExhausted: false,
    isUnlimited: false,
    resetCountdownText,
    metric: buildWidgetMetric({ id: "sample.quota", name: "每周额度", usedPercentage: 28 }, title, resetCountdownText),
  }
  const quotas = [quota]
  if (provider === "codex") {
    const name = localize("Credits余额")
    quotas.push({
      id: "sample.credits", name, usedPercentage: 0, remainingPercentage: 100,
      isExhausted: false, isUnlimited: false, isBalanceOnly: true,
      metric: { id: "sample.credits", kind: "balance", title: name, value: "0 Credits" },
    })
  }
  return {
    id: "widget-style-sample",
    provider,
    displayName: getProviderMeta(provider).displayName,
    planName: provider === "codex" ? "Pro" : "",
    isWallet: false,
    quotas,
    worstUsedPercentage: 28,
    overallStatus: "normal",
    codexResetCardsCount: provider === "codex" ? 2 : undefined,
    codexResetCardExpiry: provider === "codex" ? "3d 10h" : undefined,
  }
}
