import type { Color } from "scripting"
import {
  Button,
  Circle,
  Divider,
  HStack,
  Image,
  RoundedRectangle,
  ScrollView,
  Spacer,
  Text,
  VStack,
  useEffect,
  useState,
} from "scripting"
import { localize } from "../utils/localization"
import { loadWidgetRenderData } from "../widgets/data_source"
import type { WidgetAccountData, WidgetRenderData } from "../widgets/types"
import { MediumAccountCard } from "../widgets/views/MediumWidgetView"
import { providerCardFill } from "./ProviderCardBackground"
import { refreshAccountById, refreshAllAccountsFromBackground } from "../services/refresh_service"
import { glassCardSurface } from "./GlassCardSurface"

const MENU_BAR_REFRESH_INTERVAL_MS = 60_000

const menuBarPanelFill = {
  light: "rgba(255,255,255,0.98)",
  dark: "rgba(28,28,32,0.98)",
} as const

const CARD_HEIGHT = 178
const CARD_SPACING = 10
const HEADER_FOOTER_HEIGHT = 114

export function menuBarPanelHeight(cardCount: number) {
  if (cardCount === 0) return 210
  if (cardCount >= 3) return 640
  return HEADER_FOOTER_HEIGHT + CARD_HEIGHT * cardCount + CARD_SPACING * (cardCount - 1)
}

export function readMenuBarData() {
  return loadWidgetRenderData(undefined, "menuBar")
}

type RefreshRequest = { cardId?: string; result: Promise<boolean> }

// The menu bar session outlives its popover. Reopening it can rejoin a pending refresh.
let pendingRefresh: RefreshRequest | null = null

async function refreshMenuData(isDemoMode: boolean, card?: WidgetAccountData) {
  if (isDemoMode) return true
  if (!card) return (await refreshAllAccountsFromBackground()).failed === 0
  const ids = card.mergedAccountIds ?? [card.id]
  const results = await Promise.all(ids.map(refreshAccountById))
  return results.every(result => result.ok)
}

function statusColor(data: WidgetRenderData): Color {
  if (data.isUpdateWarning) return "systemOrange"
  if (data.accounts.some((account) => account.overallStatus === "exhausted")) {
    return "systemRed"
  }
  return "systemGreen"
}

function MenuBarAccountCard(props: {
  account: WidgetAccountData
  lastUpdatedAt: string
  onRefresh: () => void
  refreshDisabled: boolean
}) {
  return (
    <VStack
      alignment="leading"
      padding={1}
      frame={{ maxWidth: "infinity", height: CARD_HEIGHT }}
      {...glassCardSurface(providerCardFill(props.account.provider), 16)}
    >
      <MediumAccountCard
        account={props.account}
        lastUpdatedAt={props.lastUpdatedAt}
        onRefresh={props.onRefresh}
        refreshDisabled={props.refreshDisabled}
        showUpdatedAt={true}
        standalone={true}
      />
    </VStack>
  )
}

export function MacMenuBarPanel({ initialData }: { initialData: WidgetRenderData }) {
  const [data, setData] = useState(initialData)
  const [request, setRequest] = useState<RefreshRequest | null>(pendingRefresh)
  const [feedback, setFeedback] = useState<{ cardId?: string; ok: boolean } | null>(null)

  useEffect(() => {
    const timer = setInterval(() => setData(readMenuBarData()), MENU_BAR_REFRESH_INTERVAL_MS)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!request) return
    let mounted = true
    void request.result.then(ok => {
      if (!mounted) return
      setRequest(null)
      setFeedback({ cardId: request.cardId, ok })
      setData(readMenuBarData())
    })
    return () => { mounted = false }
  }, [request])

  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(null), 1800)
    return () => clearTimeout(timer)
  }, [feedback])

  const refresh = (card?: WidgetAccountData) => {
    if (pendingRefresh || request) return
    setFeedback(null)
    pendingRefresh = {
      cardId: card?.id,
      result: refreshMenuData(data.isDemoMode, card)
        .catch(() => false)
        .finally(() => { pendingRefresh = null }),
    }
    setRequest(pendingRefresh)
  }

  const refreshStatus = (cardId?: string) => {
    if (request && request.cardId === cardId) return "正在刷新..."
    if (feedback && feedback.cardId === cardId) return feedback.ok ? "已刷新" : "刷新失败"
    return undefined
  }

  const hasCards = data.accounts.length > 0
  const isRefreshing = request !== null
  const connectedCount = data.accounts.filter(
    (account) => account.overallStatus !== "exhausted" && !account.isUpdateWarning,
  ).length
  const refreshLabel = localize(refreshStatus() ?? "刷新")

  return (
    <VStack
      alignment="leading"
      spacing={0}
      padding={{ top: 14, leading: 14, bottom: 12, trailing: 14 }}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }}
      background={
        <RoundedRectangle cornerRadius={18} style="continuous" fill={menuBarPanelFill} />
      }
    >
      <HStack alignment="center" spacing={8}>
        <Image systemName="chart.bar.doc.horizontal.fill" font={18} foregroundStyle="accentColor" />
        <VStack alignment="leading" spacing={1}>
          <Text font="headline" fontWeight="bold">{localize("AI 额度看板")}</Text>
          <Text font="caption" foregroundStyle="secondaryLabel">
            {data.isDemoMode
              ? localize("演示数据")
              : !hasCards
                ? localize("暂无已添加的账号")
                : `${connectedCount}/${data.accounts.length} ${localize("已连接")}`}
          </Text>
        </VStack>
        <Spacer />
        {hasCards ? (
          <Button
            buttonStyle="bordered"
            disabled={isRefreshing}
            accessibilityLabel={refreshLabel}
            action={() => refresh()}
          >
            <HStack alignment="center" spacing={4}>
              <Image systemName="arrow.clockwise" font={11} />
              <Text font="caption" fontWeight="semibold">{refreshLabel}</Text>
            </HStack>
          </Button>
        ) : null}
        {hasCards ? <Circle fill={statusColor(data)} frame={{ width: 10, height: 10 }} /> : null}
      </HStack>

      <Divider padding={{ vertical: 10 }} />

      {!hasCards ? (
        <VStack alignment="center" spacing={8} padding={{ vertical: 26 }} frame={{ maxWidth: "infinity" }}>
          <Image systemName="tray" font={28} foregroundStyle="secondaryLabel" />
          <Text font="headline">{localize("暂无已添加的账号")}</Text>
          <Text font="caption" foregroundStyle="secondaryLabel">{localize("请先在首页添加 AI 供应商账号")}</Text>
        </VStack>
      ) : (
        <ScrollView
          axes="vertical"
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        >
          <VStack alignment="leading" spacing={CARD_SPACING} frame={{ maxWidth: "infinity" }}>
            {data.accounts.map((account) => {
              const status = refreshStatus(account.id)
              return (
                <MenuBarAccountCard
                  key={account.id}
                  account={status ? { ...account, updateStatusText: status, isUpdateWarning: status === "刷新失败" } : account}
                  lastUpdatedAt={data.lastUpdatedAt}
                  onRefresh={() => refresh(account)}
                  refreshDisabled={isRefreshing}
                />
              )
            })}
          </VStack>
        </ScrollView>
      )}

      {hasCards ? (
        <>
          <Divider padding={{ vertical: 8 }} />
          <HStack spacing={6}>
            <Image systemName="clock" font={11} foregroundStyle="secondaryLabel" />
            <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>
              {`${localize("更新于")} ${data.lastUpdatedAt || "--"}`}
            </Text>
            <Spacer />
            <Text font="caption" foregroundStyle="secondaryLabel">
              {`${data.accounts.length} ${localize("账号")}`}
            </Text>
          </HStack>
        </>
      ) : null}
    </VStack>
  )
}
