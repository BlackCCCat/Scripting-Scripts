import { Capsule, Divider, HStack, Spacer, Text, VStack } from "scripting"
import { localize } from "../../utils/localization"
import { remainingQuotaColor } from "../../utils/theme"
import type { WidgetMetric, WidgetMetricDetail } from "../types"
import type { getWidgetMetricLayout } from "../metric_data"
import { widgetBarStyle } from "../../utils/widget_progress_style"
import type { WidgetBarStyle, WidgetProgressStyle } from "../../utils/widget_progress_style"
import { WidgetProgressNumber } from "./WidgetProgressNumber"
import { WidgetProgressTrack } from "./WidgetProgressTrack"
import { WidgetCurrencyMetrics } from "./WidgetCurrencyMetrics"
import { WidgetQuotaDial } from "./WidgetQuotaDial"
import { fitWidgetQuotaRow, WidgetMetricRows } from "./WidgetMetricRows"

function metricColor(metric: WidgetMetric) {
  if (metric.kind === "quota") return remainingQuotaColor(metric.percent)
  if (metric.kind === "spend") return "systemBlue"
  if (metric.kind === "unavailable") return "secondaryLabel"
  return "label"
}

function DetailLine({ label, value, compact }: WidgetMetricDetail & { compact: boolean }) {
  return (
    <HStack alignment="firstTextBaseline" spacing={5} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <Text font={compact ? 9 : 11} foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.8}>
        {label}
      </Text>
      <Spacer minLength={0} />
      <Text font={compact ? 9.5 : 11} fontWeight="semibold" foregroundStyle="label"
        monospacedDigit={true} lineLimit={1} minScaleFactor={0.68} layoutPriority={1}>
        {value}
      </Text>
    </HStack>
  )
}

function MetricList({ metrics, compact, style, narrow }: { metrics: WidgetMetric[]; compact: boolean; style: WidgetBarStyle; narrow: boolean }) {
  const dense = metrics.length >= 4
  const preferredFont = narrow ? (dense ? 8 : 9.5) : compact ? (dense ? 8.5 : 10.5) : (dense ? 10 : 13)
  const hasDetails = metrics.some((metric) => metric.countdown || (metric.kind === "quota" && metric.count))

  const renderRow = (metric: WidgetMetric, rowHeight?: number) => {
    const detailsBelow = narrow ? (rowHeight ?? 0) >= 29 : !dense && (rowHeight === undefined || rowHeight >= 34)
    const hasRowDetails = Boolean(metric.countdown || (metric.kind === "quota" && metric.count))
    // Reserve a detail line across the list so its presence cannot move individual bars.
    const reserveDetails = detailsBelow && (rowHeight === undefined ? hasRowDetails : hasDetails)
    const { font: titleFont, barHeight, spacing } = fitWidgetQuotaRow(
      (rowHeight ?? Infinity) - (reserveDetails ? 12 : 0), preferredFont, dense ? 4 : 7, 2,
    )
    return (
      <VStack key={metric.id} alignment="leading" spacing={spacing} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <HStack alignment={metric.kind === "quota" ? "center" : "firstTextBaseline"} spacing={narrow ? 2 : 4}>
          <Text font={titleFont} fontWeight="semibold" foregroundStyle="label" lineLimit={1} minScaleFactor={0.72}>
            {metric.title}
          </Text>
          {!detailsBelow && !narrow && metric.countdown ? (
            <Text font={8} foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.75}>{metric.countdown}</Text>
          ) : null}
          <Spacer minLength={0} />
          {!detailsBelow && !narrow && metric.kind === "quota" && metric.count ? (
            <Text font={8} foregroundStyle="secondaryLabel" monospacedDigit={true}
              lineLimit={1} minScaleFactor={0.65}>{metric.count}</Text>
          ) : null}
          {metric.kind === "quota" ? (
            <WidgetProgressNumber value={metric.value} style={style} font={titleFont} color={metricColor(metric)} inList />
          ) : (
            <Text font={titleFont} fontWeight="bold" foregroundStyle={metricColor(metric)}
              monospacedDigit={true} lineLimit={1} minScaleFactor={0.7} layoutPriority={1}>
              {metric.value}
            </Text>
          )}
        </HStack>
        {metric.kind === "quota" ? <WidgetProgressTrack percent={metric.percent} height={barHeight} style={style} /> : null}
        {reserveDetails ? (
          <HStack spacing={5} frame={rowHeight === undefined ? undefined : { height: 10 }}>
            {metric.countdown ? (
              <Text font={8} foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.72}>{metric.countdown}</Text>
            ) : null}
            <Spacer minLength={0} />
            {metric.kind === "quota" && metric.count ? (
              <Text font={8} foregroundStyle="secondaryLabel" monospacedDigit={true}
                lineLimit={1} minScaleFactor={0.72} layoutPriority={1}>{metric.count}</Text>
            ) : null}
          </HStack>
        ) : null}
      </VStack>
    )
  }

  if (metrics.some(({ kind }) => kind === "quota")) {
    return <WidgetMetricRows items={metrics} renderRow={renderRow} />
  }

  return (
    <VStack alignment="leading" spacing={dense ? 3 : 6} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      {metrics.map((metric) => renderRow(metric))}
    </VStack>
  )
}

function CountdownPill({ text, compact }: { text: string; compact: boolean }) {
  return (
    <Text font={compact ? 9 : 11} fontWeight="medium" foregroundStyle="secondaryLabel"
      lineLimit={1} minScaleFactor={0.72} padding={{ horizontal: compact ? 6 : 8, vertical: 3 }}
      background={<Capsule fill="quaternarySystemFill" />}>
      {text}
    </Text>
  )
}

function MetricSummary({ metric, supplemental, compact, progressStyle, narrow }: {
  metric: WidgetMetric
  supplemental: WidgetMetric[]
  compact: boolean
  progressStyle: WidgetProgressStyle
  narrow: boolean
}) {
  const style = widgetBarStyle(progressStyle)
  const dial = compact && progressStyle === "auto" && metric.kind === "quota"
  const { countdown } = metric
  const count = metric.kind === "quota" ? metric.count : undefined
  const detailRows = [
    ...(metric.details ?? []).map((detail) => ({ ...detail, id: detail.label })),
    ...supplemental.map(({ id, title, value }) => ({ id, label: title, value })),
  ]
  const hasBreakdown = Boolean(count || detailRows.length)
  const dense = detailRows.length > 1 || Boolean(count && detailRows.length)
  const valueFont = metric.kind === "unavailable" || metric.kind === "unlimited"
    ? (compact ? 20 : 24)
    : narrow ? (dense ? 24 : 31) : compact ? (dense ? 30 : hasBreakdown ? 36 : 42) : (dense ? 34 : hasBreakdown ? 40 : 46)
  const value = metric.kind === "quota" ? (
    <WidgetProgressNumber value={metric.value} style={style} font={valueFont} color={metricColor(metric)} />
  ) : (
    <Text font={valueFont} fontWeight="heavy" foregroundStyle={metricColor(metric)}
      monospacedDigit={true} lineLimit={1} minScaleFactor={0.52} layoutPriority={1}>
      {metric.value}
    </Text>
  )
  const title = (
    <Text font={compact ? 11 : 14} fontWeight="semibold" foregroundStyle="label"
      lineLimit={dense && compact ? 1 : 2} minScaleFactor={0.8}>
      {metric.title}
    </Text>
  )
  const track = metric.kind === "quota" ? (
    <WidgetProgressTrack percent={metric.percent} height={compact ? (dense ? 8 : 9) : 11} style={style} />
  ) : null

  if (!compact) {
    return (
      <VStack alignment="leading" spacing={7} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <HStack alignment="center" spacing={9} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {value}
          {title}
          {countdown ? <Spacer minLength={0} /> : null}
          {countdown ? <CountdownPill text={countdown} compact={false} /> : null}
        </HStack>
        {track}
        {hasBreakdown ? (
          <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}
            padding={{ horizontal: 9, vertical: 5 }}
            background={{ style: "quaternarySystemFill", shape: { type: "rect", cornerRadius: 8, style: "continuous" } }}>
            {count ? <DetailLine label={localize("剩余")} value={count} compact={false} /> : null}
            {detailRows.map(({ id, label, value }) => <DetailLine key={id} label={label} value={value} compact={false} />)}
          </VStack>
        ) : null}
      </VStack>
    )
  }

  // Share the bottom line between the countdown and one secondary balance.
  const pairedBalance = supplemental.length === 1 && detailRows.length === 1 ? detailRows[0] : undefined
  const pinFooter = supplemental.length > 0
  const footer = (
    <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      {pairedBalance ? (
        <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {!dial ? <Divider /> : null}
          {narrow && countdown ? (
            <VStack alignment="trailing" spacing={1} frame={{ maxWidth: "infinity", alignment: "trailing" }}>
              <Text font={8} foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.7}>{countdown}</Text>
              <Text font={10} fontWeight="semibold" monospacedDigit lineLimit={1} minScaleFactor={0.65}>
                {pairedBalance.value}
              </Text>
            </VStack>
          ) : (
            <HStack spacing={5} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <Text font={9.5} foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.72}>
                {countdown ?? pairedBalance.label}
              </Text>
              <Spacer minLength={0} />
              <Text font={10} fontWeight="semibold" foregroundStyle="label" monospacedDigit={true}
                lineLimit={1} minScaleFactor={0.68} layoutPriority={1}
                accessibilityLabel={`${pairedBalance.label}: ${pairedBalance.value}`}>
                {pairedBalance.value}
              </Text>
            </HStack>
          )}
        </VStack>
      ) : countdown ? <CountdownPill text={countdown} compact={true} /> : null}
      {count ? (
        <Text font={9} foregroundStyle="secondaryLabel" monospacedDigit={true}
          lineLimit={1} minScaleFactor={0.72}>{count}</Text>
      ) : null}
      {!pairedBalance ? detailRows.map(({ id, label, value }) => (
        <DetailLine key={id} label={label} value={value} compact={true} />
      )) : null}
    </VStack>
  )
  return (
    <VStack alignment="leading" spacing={dense || dial ? 3 : 5}
      frame={{ maxWidth: "infinity", maxHeight: dial || pinFooter ? "infinity" : undefined, alignment: "leading" }}>
      {dial ? <WidgetQuotaDial percent={metric.percent} value={metric.value} title={metric.title} /> : (
        <VStack alignment="leading" spacing={5} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <VStack alignment="leading" spacing={0}>{value}{title}</VStack>
          {track}
        </VStack>
      )}
      {pinFooter && !dial ? <Spacer minLength={0} /> : null}
      {hasBreakdown || countdown ? footer : null}
    </VStack>
  )
}

export function WidgetMetricBody({ layout, compact, progressStyle = "auto", narrow = false }: {
  layout: ReturnType<typeof getWidgetMetricLayout>
  compact: boolean
  progressStyle?: WidgetProgressStyle
  narrow?: boolean
}) {
  const { metrics, primary, supplemental, currencyMetrics } = layout
  if (currencyMetrics) return <WidgetCurrencyMetrics metrics={currencyMetrics} compact={compact} narrow={narrow} />
  if (primary) return <MetricSummary narrow={narrow} metric={primary} supplemental={supplemental} compact={compact} progressStyle={progressStyle} />
  if (metrics.length) return <MetricList narrow={narrow} metrics={metrics} compact={compact} style={widgetBarStyle(progressStyle)} />
  return (
    <Text font={compact ? 14 : 17} fontWeight="semibold" foregroundStyle="secondaryLabel" lineLimit={2}>
      {localize("暂无配额数据")}
    </Text>
  )
}
