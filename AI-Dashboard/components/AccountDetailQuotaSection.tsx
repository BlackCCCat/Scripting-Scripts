import { HStack, LabeledContent, Section, Spacer, Text, useMemo, VStack } from "scripting"
import type { QuotaSnapshot, WalletBalance } from "../models/types"
import { DashboardAnimationContext, useDashboardMetricAnimation } from "../utils/dashboard_metric_animation"
import { localize } from "../utils/localization"
import {
  formatShortDateTime,
  formatWalletAmount,
  formatWindowQuotaBreakdown,
  formatWindowRemainingFraction,
  formatWindowTitle,
} from "../utils/quota_formatting"
import { remainingQuotaColor } from "../utils/theme"
import { DashboardQuotaProgress } from "./DashboardQuotaProgress"

function DetailWalletRow({ title, wallet }: { title: string; wallet: WalletBalance }) {
  const metrics = useDashboardMetricAnimation({ total: wallet.total }, "wallet")
  const total = Number.isFinite(wallet.total) ? metrics.value("total") : wallet.total
  return (
    <LabeledContent
      {...metrics.lifecycle}
      title={title}
      value={formatWalletAmount(total, wallet)}
    />
  )
}

export function AccountDetailQuotaSection({ snapshot, animationsEnabled }: {
  snapshot: QuotaSnapshot
  animationsEnabled: boolean
}) {
  // Scope playback to the detail presentation so it starts independently of the Dashboard tab.
  const animation = useMemo(() => ({
    active: true,
    visit: 0,
    enabled: animationsEnabled,
  }), [animationsEnabled])

  return (
    <DashboardAnimationContext.Provider value={animation}>
      <Section
        header={<Text>{`${localize("最新采集额度明细")} (${snapshot.windows.length})`}</Text>}
        footer={
          <Text>
            {localize(`采集时间：${formatShortDateTime(snapshot.collectedAt) ?? snapshot.collectedAt}`)}
          </Text>
        }
      >
        {snapshot.windows.map((win) => {
          if (win.wallet) {
            return <DetailWalletRow key={win.id} title={localize(win.name)} wallet={win.wallet} />
          }
          const remFrac = formatWindowRemainingFraction(win)
          const breakdown = formatWindowQuotaBreakdown(win)
          const statusColor = remainingQuotaColor(
            breakdown.remainingPercent,
            win.isExhausted
          )
          return (
            <VStack
              key={win.id}
              alignment="leading"
              spacing={6}
              frame={{ maxWidth: "infinity", alignment: "leading" }}
            >
              <HStack>
                <Text font="subheadline">{localize(formatWindowTitle(win))}</Text>
                <Spacer />
                <Text
                  font="caption"
                  fontWeight="semibold"
                  monospacedDigit={true}
                  foregroundStyle={
                    win.isUnlimited ? "systemGreen" : statusColor
                  }
                >
                  {localize(breakdown.primaryRemainingText)}
                </Text>
              </HStack>
              {remFrac !== null ? (
                <DashboardQuotaProgress
                  fraction={remFrac}
                  remainingPercent={breakdown.remainingPercent}
                  isExhausted={win.isExhausted}
                />
              ) : null}
              <Text font="caption2" foregroundStyle="secondaryLabel">
                {localize(breakdown.secondaryUsedText)}
              </Text>
            </VStack>
          )
        })}
      </Section>
    </DashboardAnimationContext.Provider>
  )
}
