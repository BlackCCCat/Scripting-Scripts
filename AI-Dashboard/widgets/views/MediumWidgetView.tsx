import { localizeAccountName } from "../../utils/providers_catalog"
import { localize } from "../../utils/localization"
import { widgetBarStyle } from "../../utils/widget_progress_style"
import {
  Button,
  Capsule,
  Divider,
  GeometryReader,
  HStack,
  Image,
  Spacer,
  Text,
  VStack,
  ZStack,
} from "scripting"
import { widgetRefreshIntent } from "../../app_intents"
import { ProviderIconView } from "../../components/ProviderIconView"
import { widgetGridRows } from "../card_layout"
import { SmallWidgetView } from "./SmallWidgetView"
import { MultiQuotaAdaptiveList } from "../components/MultiQuotaAdaptiveList"
import { WidgetMetricBody } from "../components/WidgetMetricBody"
import { getWidgetMetricLayout } from "../metric_data"
import { WidgetQuotaStatusDot } from "../components/WidgetQuotaStatusDot"
import type { WidgetAccountData } from "../types"
import { getQuotaStatusColor, widgetProviderTitle } from "../utils"

export function MediumAccountCard(props: {
  account: WidgetAccountData
  lastUpdatedAt?: string
  heightMode?: "normal" | "compact"
  showUpdatedAt?: boolean
  adaptTransparent?: boolean
  preview?: boolean
  standalone?: boolean
  placement?: "grid" | "stack"
  onRefresh?: () => void
  refreshDisabled?: boolean
}) {
  const { account, lastUpdatedAt, heightMode = "normal", showUpdatedAt = false, adaptTransparent = false, standalone = false, preview = false } = props
  const isCompact = heightMode === "compact"
  const statusColor = account.statusColor ?? getQuotaStatusColor(account.worstUsedPercentage)
  const quotaCount = account.quotas.length
  const metricLayout = getWidgetMetricLayout(account)
  const layout = standalone || metricLayout.currencyMetrics ? metricLayout : undefined
  const hasPrimary = Boolean(layout?.primary || layout?.currencyMetrics)
  const statusText = account.updateStatusText ||
    ((!layout || layout.metrics.some(({ kind }) => kind !== "unavailable")) && lastUpdatedAt
      ? `更新于 ${lastUpdatedAt}`
      : "")
  const multiCard = props.placement !== undefined
  const hitInset = multiCard ? 7 : 0
  const refreshing = account.updateStatusText === "正在刷新..."
  const refreshColor = refreshing ? "systemBlue" : account.isUpdateWarning ? "systemOrange" : "secondaryLabel"

  // 根据不同容器高度自适应调整进度条高度与字号
  const barHeight = isCompact
    ? quotaCount <= 3 ? 6.5 : quotaCount === 4 ? 5.5 : 4.5
    : quotaCount <= 3 ? 10 : quotaCount === 4 ? 7.5 : 5.5

  const titleFont = isCompact
    ? quotaCount <= 3 ? 11.5 : quotaCount === 4 ? 10 : 8.5
    : quotaCount <= 3 ? 14.5 : quotaCount === 4 ? 11.5 : 9.5

  const valueFont = titleFont
  const watermarkSize = isCompact ? 95 : 145

  return (
    <ZStack
      alignment="center"
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      padding={
        isCompact
          ? { top: 6, leading: 11, bottom: 6, trailing: 11 }
          : { top: 9, leading: 13, bottom: 9, trailing: 13 }
      }
      widgetURL={preview || props.placement === "grid" || props.onRefresh ? undefined : `ai-dashboard://account/${account.id}`}
    >
      {/* 背景大水印 (尺寸自适应，透明度 0.48) */}
      <HStack
        alignment="bottom"
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      >
        <Spacer />
        <ProviderIconView
          provider={account.provider}
          size={watermarkSize}
          rawEmblemOnly={true}
          dimmed={true}
          opacity={0.48}
        />
      </HStack>

      {/* 前景内容：单卡通栏垂直排布，进度条宽度适应卡片全宽 */}
      <VStack
        alignment="leading"
        spacing={isCompact ? 3 : quotaCount <= 3 ? 5 : 4}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "leading" }}
      >
        {/* 顶部标题栏：供应商名称、重置预测、套餐、重置卡、更新时间与健康状态 */}
        <HStack alignment="center" spacing={4} frame={{ maxWidth: "infinity" }}>
          <Text font={isCompact ? 13 : 15} fontWeight="heavy" lineLimit={1} minScaleFactor={standalone ? 0.75 : undefined}>
            {localizeAccountName(account.provider, props.onRefresh ? account.displayName : widgetProviderTitle(account))}
          </Text>

          {/* 重置预测直接显示在标题后 */}
          {account.codexResetForecast?.scheduledText || account.codexResetForecast?.probabilityText ? (
            <HStack
              alignment="center"
              spacing={2.5}
              padding={{ horizontal: 4.5, vertical: 1.2 }}
              background={<Capsule fill="quaternarySystemFill" />}
            >
              <Image systemName="sparkles" font={isCompact ? 7.5 : 8.5} foregroundStyle="systemIndigo" />
              <Text font={isCompact ? 7.5 : 8.5} fontWeight="bold" foregroundStyle="systemIndigo" lineLimit={1}>
                {localize(`⚡️${account.codexResetForecast.scheduledText || account.codexResetForecast.probabilityText}`)}
              </Text>
            </HStack>
          ) : null}

          {account.planName ? (
            <Text
              font={isCompact ? 7 : 7.5}
              fontWeight="bold"
              foregroundStyle="secondaryLabel"
              padding={{ horizontal: 3.5, vertical: 0.8 }}
              background={<Capsule fill="quaternarySystemFill" />}
              lineLimit={1}
            >
              {localize(account.planName)}
            </Text>
          ) : null}

          {account.codexResetCardsCount !== undefined ? (
            <Text
              font={isCompact ? 7 : 7.5}
              fontWeight="bold"
              foregroundStyle="systemIndigo"
              layoutPriority={account.codexResetCardExpiry ? 1 : undefined}
              padding={{ horizontal: 3.5, vertical: 0.8 }}
              background={<Capsule fill="quaternarySystemFill" />}
              lineLimit={1}
            >
              {`🎟️ x${account.codexResetCardsCount}${account.codexResetCardExpiry ? ` · ${account.codexResetCardExpiry}` : ""}`}
            </Text>
          ) : null}

          <Spacer />

          {/* 菜单栏使用原生点击事件，桌面小组件使用 App Intent。 */}
          {!preview && (multiCard || showUpdatedAt) ? (
            <Button
              {...(props.onRefresh
                ? { action: props.onRefresh, disabled: props.refreshDisabled }
                : { intent: widgetRefreshIntent(account) })}
              buttonStyle="plain"
              padding={-hitInset}
              accessibilityLabel={localize("刷新")}
            >
              <HStack alignment="center" spacing={3} padding={hitInset} contentShape="rect">
                {showUpdatedAt && statusText ? (
                  <Text font={isCompact ? 7 : 8} foregroundStyle={refreshColor} lineLimit={1}
                    minScaleFactor={standalone ? 0.75 : undefined}>
                    {localize(statusText)}
                  </Text>
                ) : null}
                <Image systemName="arrow.triangle.2.circlepath" font={isCompact ? 7 : standalone ? 10 : 8}
                  foregroundStyle={refreshColor} />
              </HStack>
            </Button>
          ) : null}

          <WidgetQuotaStatusDot
            usedPercentage={account.worstUsedPercentage}
            overallStatus={account.overallStatus}
            statusColor={statusColor}
            adaptTransparent={adaptTransparent}
            isCompact={isCompact}
            baseSize={isCompact ? 5 : 5.5}
          />
        </HStack>

        {!hasPrimary ? <Divider /> : null}

        {/* 核心数据呈现 */}
        {layout ? (
          <VStack alignment="leading" frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: hasPrimary ? "leading" : "topLeading" }}>
            <WidgetMetricBody layout={layout} compact={false} progressStyle={account.progressStyle} />
          </VStack>
        ) : (
          <VStack
            alignment="leading"
            spacing={isCompact ? 2.5 : quotaCount <= 3 ? 3.5 : 2.5}
            frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          >
            <MultiQuotaAdaptiveList
              quotas={account.quotas.slice(0, 5)}
              style={widgetBarStyle(account.progressStyle)}
              compact={isCompact || quotaCount >= 4}
              forceInline={false}
              showCountdown={true}
              barHeight={barHeight}
              titleFont={titleFont}
              valueFont={valueFont}
            />
          </VStack>
        )}
      </VStack>
    </ZStack>
  )
}

type WidgetCardProps = {
  accounts: WidgetAccountData[]
  lastUpdatedAt?: string
  adaptTransparent?: boolean
  preview?: boolean
}

// Use the same small cards and column sizing for all side-by-side layouts.
export function widgetCardGrid({ accounts, lastUpdatedAt, adaptTransparent, preview }: WidgetCardProps, rows: 1 | 2 | 3) {
  return (
    <GeometryReader frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      {({ size }) => {
        const grid = widgetGridRows(accounts, rows, size.width > size.height)
        const height = Math.max(0, (size.height - grid.length + 1) / grid.length)
        return (
          <VStack spacing={0} frame={{ width: size.width, height: size.height }}
            widgetURL={preview ? undefined : "ai-dashboard://overview"}>
            {grid.map((row, rowIndex) => {
              const columns = row.reduce((sum, cell) => sum + cell.span, 0)
              const unit = Math.max(0, (size.width - columns + 1) / columns)
              return (
                <VStack key={row[0].account.id} spacing={0}>
                  {rowIndex > 0 ? <Divider frame={{ height: 1 }} /> : null}
                  <HStack spacing={0} frame={{ width: size.width, height }}>
                    {row.map(({ account, span }, index) => (
                      <HStack key={account.id} spacing={0}>
                        {index > 0 ? <Divider frame={{ width: 1 }} padding={{ vertical: 12 }} /> : null}
                        <VStack spacing={0} frame={{ width: unit * span + span - 1, height }} clipped={true}>
                          {span === 1 ? (
                            <SmallWidgetView account={account} columnWidth={unit} lastUpdatedAt={lastUpdatedAt}
                              preview={preview} adaptTransparent={adaptTransparent} />
                          ) : (
                            <MediumAccountCard account={account} heightMode={height < 155 ? "compact" : "normal"}
                              placement="grid" preview={preview} adaptTransparent={adaptTransparent} />
                          )}
                        </VStack>
                      </HStack>
                    ))}
                  </HStack>
                </VStack>
              )
            })}
          </VStack>
        )
      }}
    </GeometryReader>
  )
}

export function MediumWidgetView(props: WidgetCardProps & { hasWidgetParameter?: boolean }) {
  const { accounts, lastUpdatedAt, adaptTransparent, preview } = props

  if (!accounts || accounts.length === 0) {
    return (
      <VStack
        alignment="leading"
        spacing={8}
        padding={16}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      >
        <Image
          systemName="chart.bar.doc.horizontal.fill"
          font={22}
          foregroundStyle="accentColor"
        />
        <Text font="headline" fontWeight="bold">
          {localize("AI 额度看板")}</Text>
        <Text font="subheadline" foregroundStyle="secondaryLabel">
          {localize(props.hasWidgetParameter ? "未匹配到账号，请检查小组件参数" : "暂未配置监控账号，请打开应用添加供应商")}</Text>
      </VStack>
    )
  }

  if (props.hasWidgetParameter && accounts.length > 1) return widgetCardGrid(props, 1)

  return (
    <MediumAccountCard
      account={accounts[0]}
      lastUpdatedAt={lastUpdatedAt}
      heightMode="normal"
      standalone={true}
      preview={preview}
      showUpdatedAt={true}
      adaptTransparent={adaptTransparent}
    />
  )
}
