import { HStack, Spacer, Text, VStack } from "scripting"
import type { WidgetCurrencyMetric } from "../metric_data"

const displayTitle = (metric: WidgetCurrencyMetric) => {
  const prefix = `${metric.currency} `
  const suffix = ` (${metric.currency})`
  const title = metric.title.startsWith(prefix) ? metric.title.slice(prefix.length) : metric.title
  return title.endsWith(suffix) ? title.slice(0, -suffix.length) : title
}

const amountColor = (metric: WidgetCurrencyMetric) => metric.kind === "spend" ? "systemBlue" as const : "label" as const

function CurrencyTitle({ metric, font }: { metric: WidgetCurrencyMetric; font: number }) {
  return (
    <Text font={font} fontWeight="semibold" foregroundStyle="secondaryLabel"
      lineLimit={2} minScaleFactor={0.78} fixedSize={{ horizontal: false, vertical: true }}
      frame={{ maxWidth: "infinity", alignment: "leading" }}>
      {displayTitle(metric)}
    </Text>
  )
}

function CurrencyValue({ metric, font, compact }: {
  metric: WidgetCurrencyMetric
  font: number
  compact: boolean
}) {
  return (
    <HStack alignment="firstTextBaseline" spacing={5} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <Text font={font} fontWeight="heavy" fontDesign="rounded" foregroundStyle={amountColor(metric)} monospacedDigit={true}
        lineLimit={1} minScaleFactor={0.48} layoutPriority={1}>
        {metric.value}
      </Text>
      <Spacer minLength={0} />
      <Text font={compact ? 8 : 10} fontWeight="medium" foregroundStyle="secondaryLabel"
        lineLimit={1} fixedSize={{ horizontal: true, vertical: false }} layoutPriority={2}>
        {metric.currency}
      </Text>
    </HStack>
  )
}

export function WidgetCurrencyMetrics({ metrics, compact, narrow }: { metrics: WidgetCurrencyMetric[]; compact: boolean; narrow?: boolean }) {
  const [metric] = metrics
  if (!metric) return null

  if (metrics.length > 1) {
    const dense = metrics.length >= 4
    const tight = compact && metrics.length >= 3
    return (
      <VStack alignment="leading" spacing={tight ? 3 : dense ? 4 : compact ? 5 : 6}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "leading" }}>
        {metrics.map((item) => {
          if (dense) {
            return (
              <HStack key={item.id} alignment="firstTextBaseline" spacing={5}>
                <Text font={compact ? 8.5 : 10} foregroundStyle="secondaryLabel"
                  lineLimit={2} minScaleFactor={0.76} fixedSize={{ horizontal: false, vertical: true }}>
                  {item.title}
                </Text>
                <Spacer minLength={0} />
                <Text font={compact ? 11 : 14} fontWeight="bold" fontDesign="rounded" monospacedDigit={true}
                  foregroundStyle={amountColor(item)} lineLimit={1} minScaleFactor={0.65} layoutPriority={1}>
                  {item.value}
                </Text>
              </HStack>
            )
          }
          return (
            <VStack key={item.id} alignment="leading" spacing={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <CurrencyTitle metric={item} font={tight ? 9 : compact ? 10 : 11} />
              <CurrencyValue metric={item} font={tight ? 16 : compact ? 19 : 22} compact={compact} />
            </VStack>
          )
        })}
      </VStack>
    )
  }

  const details = metric.details ?? []
  const hasDetails = details.length > 0 || Boolean(metric.countdown)

  return (
    <VStack alignment="leading" spacing={compact ? 5 : 6}
      frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "leading" }}>
      <VStack alignment="leading" spacing={compact ? 3 : 5}
        frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "leading" }}>
        <CurrencyTitle metric={metric} font={compact ? 11 : 13} />
        <CurrencyValue
          metric={metric}
          font={narrow ? 21 : compact ? (hasDetails ? 34 : 43) : (hasDetails ? 41 : 50)}
          compact={compact}
        />
      </VStack>

      {hasDetails ? (
        <VStack alignment="leading" spacing={3}>
          {details.length > 0 ? (
            <HStack alignment="top" spacing={compact ? 8 : 12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              {details.map(({ label, value }) => (
                <VStack key={label} alignment="leading" spacing={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  <Text font={compact ? 8 : 9} foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.8}>
                    {label}
                  </Text>
                  <Text font={compact ? 10 : 12} fontWeight="semibold" monospacedDigit={true}
                    lineLimit={1} minScaleFactor={0.68}>
                    {value}
                  </Text>
                </VStack>
              ))}
            </HStack>
          ) : null}
          {metric.countdown ? (
            <Text font={compact ? 8 : 9} foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.78}>
              {metric.countdown}
            </Text>
          ) : null}
        </VStack>
      ) : null}
    </VStack>
  )
}
