import { localize } from "../../utils/localization"
import {
  Text,
  VStack,
} from "scripting"
import type { WidgetBarStyle } from "../../utils/widget_progress_style"
import type { WidgetQuotaItem } from "../types"
import { QuotaProgressBar } from "./QuotaProgressBar"
import { fitWidgetQuotaRow, WidgetMetricRows } from "./WidgetMetricRows"

export function MultiQuotaAdaptiveList(props: {
  quotas: WidgetQuotaItem[]
  style?: WidgetBarStyle
  compact?: boolean
  forceInline?: boolean
  barHeight?: number
  showCountdown?: boolean
  titleFont?: number
  valueFont?: number
}) {
  const {
    quotas,
    style,
    compact = false,
    forceInline,
    barHeight,
    showCountdown = true,
    titleFont,
    valueFont,
  } = props

  if (!quotas || quotas.length === 0) {
    return (
      <VStack alignment="leading" spacing={2}>
        <Text font={10} foregroundStyle="secondaryLabel">
          {localize("暂无配额数据")}</Text>
      </VStack>
    )
  }

  // 默认采用标题在进度条上方、进度条铺满全宽的标准排版；仅当显式指定 forceInline 时启用单行
  const shouldUseInline = forceInline === true
  const renderRow = (item: WidgetQuotaItem, rowHeight?: number) => {
    const rowCompact = compact || shouldUseInline
    const fallbackFont = rowCompact ? 9.5 : 12
    const font = titleFont ?? fallbackFont
    const fit = rowHeight === undefined ? undefined : fitWidgetQuotaRow(
      rowHeight, font, barHeight ?? (rowCompact ? 6.5 : 10), rowCompact ? 2 : 4,
    )
    return (
      <QuotaProgressBar
        key={item.id}
        item={item}
        style={style}
        compact={rowCompact}
        inline={shouldUseInline}
        barHeight={fit?.barHeight ?? barHeight}
        rowSpacing={fit?.spacing}
        showCountdown={showCountdown}
        titleFont={fit?.font ?? titleFont}
        valueFont={fit ? Math.min(valueFont ?? fallbackFont, fit.font) : valueFont}
      />
    )
  }
  if (!shouldUseInline && quotas.length > 1 && quotas.some(({ metric }) => metric.kind === "quota")) {
    return <WidgetMetricRows items={quotas} renderRow={renderRow} />
  }

  return (
    <VStack
      alignment="leading"
      spacing={shouldUseInline ? 3 : compact ? 3.5 : 5}
      frame={{ maxWidth: "infinity" }}
    >
      {quotas.map((item) => renderRow(item))}
    </VStack>
  )
}
