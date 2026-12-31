import { NavigationStack, Script, Tab, TabView, useEffect, useState } from "scripting"
import { refreshLanguage, t } from "../local/localization"
import { useLanguage } from "./useLanguage"
import { accounts, credentialSyncEnabled, readableSyncedAccounts, reconcileSyncedCredentials, restoreSyncedAccounts } from "../local/store"
import { refreshServiceActivityLanguage } from "../local/gateway"
import { refreshBalance } from "../local/upstream"
import { OverviewPage } from "./Overview"
import { AccountsPage } from "./Accounts"
import { CreditsPage } from "./Credits"
import { DataPage } from "./Data"
import { MorePage } from "./More"
import { useReleaseNotes } from "./ReleaseNotes"
import { accent } from "./Shared"
import { foregroundInterval } from "./foregroundInterval"

export function App() {
  useLanguage()
  const [revision, setRevision] = useState(0)
  const [dataRevision, setDataRevision] = useState(0)
  const releaseNotes = useReleaseNotes()
  const changed = () => setRevision(value => value + 1)
  useEffect(() => {
    let active = true, refreshing = false
    let lastCloudCount: number | null = null
    async function refreshBalances() {
      if (refreshing) return
      refreshing = true
      try {
        try {
          restoreSyncedAccounts()
          const cleanup = reconcileSyncedCredentials()
          if (cleanup.failed) console.warn(`${cleanup.failed} 条旧本机凭据暂未清理`)
        } catch (error) { console.warn("iCloud 账号恢复或凭据清理失败", error) }
        await Promise.allSettled(accounts().map(account => refreshBalance(account.uid)))
        if (active) setDataRevision(value => value + 1)
      } finally { refreshing = false }
    }
    void refreshBalances()
    const stopCloudRefresh = foregroundInterval(() => {
      if (!credentialSyncEnabled()) return
      try {
        const added = restoreSyncedAccounts()
        const cleanup = reconcileSyncedCredentials()
        const cloudCount = readableSyncedAccounts()
        if (added || cleanup.removed || cloudCount !== null && cloudCount !== lastCloudCount) setDataRevision(value => value + 1)
        lastCloudCount = cloudCount
        if (added) void refreshBalances()
      } catch (error) { console.warn("iCloud 账号恢复失败", error) }
    }, 30_000)
    const removeResume = Script.onResume(() => {
      if (refreshLanguage()) void refreshServiceActivityLanguage().catch(error => console.warn(error))
      setDataRevision(value => value + 1)
      void refreshBalances()
    })
    return () => { active = false; stopCloudRefresh(); removeResume() }
  }, [])
  const visibleRevision = revision + dataRevision
  return <TabView tint={accent} sheet={releaseNotes}>
    <Tab title={t("概览")} systemImage="speedometer" value={0}><NavigationStack><OverviewPage revision={visibleRevision} onChanged={changed} /></NavigationStack></Tab>
    <Tab title={t("账号")} systemImage="person.2.fill" value={1}><NavigationStack><AccountsPage revision={visibleRevision} onChanged={changed} /></NavigationStack></Tab>
    <Tab title={t("积分")} systemImage="chart.pie.fill" value={2}><NavigationStack><CreditsPage revision={visibleRevision} onChanged={changed} /></NavigationStack></Tab>
    <Tab title={t("数据")} systemImage="chart.bar.fill" value={3}><NavigationStack><DataPage revision={visibleRevision} /></NavigationStack></Tab>
    <Tab title={t("更多")} systemImage="ellipsis.circle.fill" value={4}><NavigationStack><MorePage onAccountsChanged={changed} /></NavigationStack></Tab>
  </TabView>
}
