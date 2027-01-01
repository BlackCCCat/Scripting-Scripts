import { localize } from "../../utils/localization"
import {
  Button,
  HStack,
  Image,
  Spacer,
  Text,
  VStack,
  ZStack,
} from "scripting"
import { widgetRefreshIntent } from "../../app_intents"
import { ProviderIconView } from "../../components/ProviderIconView"
import { CodexForecastPill } from "../components/CodexForecastPill"
import { WidgetHeader } from "../components/WidgetHeader"
import { WidgetMetricBody } from "../components/WidgetMetricBody"
import { getWidgetMetricLayout } from "../metric_data"
import type { WidgetAccountData } from "../types"

export function SmallWidgetView(props: {
  account?: WidgetAccountData
  hasWidgetParameter?: boolean
  columnWidth?: number
  lastUpdatedAt?: string
  adaptTransparent?: boolean
  preview?: boolean
}) {
  const { account, lastUpdatedAt, adaptTransparent, preview = false } = props

  if (!account) {
    return (
      <VStack
        alignment="leading"
        spacing={8}
        padding={14}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      >
        <Image
          systemName="chart.bar.doc.horizontal.fill"
          font={20}
          foregroundStyle="accentColor"
        />
        <Text font="headline" fontWeight="bold">
          {localize("AI 额度看板")}</Text>
        <Spacer />
        <Text font="caption2" foregroundStyle="secondaryLabel">
          {localize(props.hasWidgetParameter ? "未匹配到账号，请检查小组件参数" : "请在小组件参数中指定供应商（如 codex）或在应用内添加账号")}</Text>
      </VStack>
    )
  }

  const embedded = props.columnWidth !== undefined
  // 扩大并排小卡按钮的点击区域，外侧抵消内边距以保持原有排版。
  const hitInset = embedded ? 7 : 0
  const narrow = props.columnWidth !== undefined && props.columnWidth < 146
  const inset = narrow ? 7 : 12
  const watermarkSize = props.columnWidth === undefined ? 110 : Math.max(0, Math.min(110, props.columnWidth - 2 * inset))
  const layout = getWidgetMetricLayout(account)
  const hasData = layout.metrics.some(({ kind }) => kind !== "unavailable")
  const statusText = account.updateStatusText || (hasData && lastUpdatedAt ? `更新于 ${lastUpdatedAt}` : "")
  const useSummary = Boolean(layout.primary)
  const refreshing = account.updateStatusText === "正在刷新..."
  const refreshColor = refreshing ? "systemBlue" : account.isUpdateWarning ? "systemOrange" : "secondaryLabel"
  const statusLabel = statusText ? localize(statusText) : ""
  const refreshLabel = localize("刷新")
  const showStatus = Boolean(statusLabel) && (!useSummary || refreshing || account.isUpdateWarning)
  const hasCodexForecast = Boolean(
    account.codexResetForecast?.scheduledText || account.codexResetForecast?.probabilityText
  )

  const useDial = layout.primary?.kind === "quota" && (account.progressStyle ?? "auto") === "auto"
  const showStatusAboveBody = useDial || layout.supplemental.length > 0
  const statusRow = !preview && (hasCodexForecast || showStatus || !useSummary) ? (
    <HStack alignment="center" spacing={4} frame={{ maxWidth: "infinity" }}>
      {hasCodexForecast ? <CodexForecastPill forecast={account.codexResetForecast} compact={true} /> : null}
      <Spacer minLength={0} />
      {useSummary ? (
        showStatus ? (
          <Text font={8} foregroundStyle={refreshColor} lineLimit={1} minScaleFactor={0.75}>
            {statusLabel}
          </Text>
        ) : null
      ) : (
        <Button intent={widgetRefreshIntent(account)} buttonStyle="plain" padding={-hitInset} accessibilityLabel={refreshLabel}>
          <HStack alignment="center" spacing={3} padding={hitInset} contentShape="rect">
            {statusLabel ? (
              <Text font={8} foregroundStyle={refreshColor} lineLimit={1} minScaleFactor={0.75}>
                {statusLabel}
              </Text>
            ) : null}
            <Image systemName="arrow.triangle.2.circlepath" font={9} foregroundStyle={refreshColor} />
          </HStack>
        </Button>
      )}
    </HStack>
  ) : null

  return (
    <ZStack
      alignment="center"
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      padding={{ top: 10, leading: inset, bottom: 8, trailing: inset }}
      widgetURL={preview || embedded ? undefined : `ai-dashboard://account/${account.id}`}
    >
      {/* 背景半透明纯图标大水印 (清晰显眼，无任何多余色块底盒) */}
      <HStack
        alignment={useDial ? "center" : "bottom"}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      >
        <Spacer minLength={useDial ? 0 : undefined} />
        <ProviderIconView
          provider={account.provider}
          size={watermarkSize}
          rawEmblemOnly={true}
          dimmed={true}
          opacity={0.46}
        />
        {useDial ? <Spacer minLength={0} /> : null}
      </HStack>

      {/* 前景内容 */}
      <VStack
        alignment="leading"
        spacing={3}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "leading" }}
      >
        {/* 头部：展示供应商名称、套餐徽标、状态圆点 */}
        <WidgetHeader
          account={account}
          showIcon={embedded}
          narrow={narrow}
          adaptTransparent={adaptTransparent}
          trailing={useSummary && !preview ? (
            <Button intent={widgetRefreshIntent(account)} buttonStyle="plain" padding={-hitInset}
              accessibilityLabel={statusLabel ? `${refreshLabel}, ${statusLabel}` : refreshLabel}>
              <Image systemName="arrow.triangle.2.circlepath" font={10} foregroundStyle={refreshColor}
                padding={hitInset} contentShape="rect" />
            </Button>
          ) : undefined}
        />

        {showStatusAboveBody ? statusRow : null}
        <VStack alignment="leading" frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "leading" }}>
          <WidgetMetricBody layout={layout} compact={true} narrow={narrow} progressStyle={account.progressStyle} />
        </VStack>

        {!showStatusAboveBody ? statusRow : null}
      </VStack>
    </ZStack>
  )
}
