import { AppIntentManager, AppIntentProtocol, Widget } from "scripting"
import { refreshWidgetCard } from "./services/refresh_service"
import { widgetCardAccountIds } from "./widgets/account_selection"
import type { WidgetAccountData } from "./widgets/types"

export const ACTIVE_WALLET_KEY = "ai-dashboard:active-wallet:v1"

/**
 * 将选中的钱包卡片置于首位
 */
export const SelectWalletIntent = AppIntentManager.register({
  name: "SelectWalletIntent",
  protocol: AppIntentProtocol.AppIntent,
  perform: async (providerId: string) => {
    if (providerId) {
      Storage.set(ACTIVE_WALLET_KEY, providerId)
      Widget.reloadAll()
    }
  },
})

export const RefreshAIDashboardCardIntent = AppIntentManager.register({
  name: "RefreshAIDashboardCardIntent",
  protocol: AppIntentProtocol.AppIntent,
  perform: async (params: { accountIds: string[] }) => {
    const accountIds = params?.accountIds
    if (!Array.isArray(accountIds) || accountIds.length < 1 || accountIds.length > 2 ||
        accountIds.some(id => typeof id !== "string" || !id)) return
    await refreshWidgetCard([...new Set(accountIds)])
  },
})

export function widgetRefreshIntent(account: WidgetAccountData) {
  return RefreshAIDashboardCardIntent({ accountIds: widgetCardAccountIds(account) })
}
