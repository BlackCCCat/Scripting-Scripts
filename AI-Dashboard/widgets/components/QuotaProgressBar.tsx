import { localize } from "../../utils/localization"
import {
  HStack,
  Spacer,
  Text,
  VStack,
} from "scripting"
import type { WidgetQuotaItem } from "../types"
import { formatWidgetCountdown } from "../utils"
import { remainingQuotaColor } from "../../utils/theme"
import type { WidgetBarStyle } from "../../utils/widget_progress_style"
import { WidgetProgressNumber } from "./WidgetProgressNumber"
import { WidgetProgressTrack } from "./WidgetProgressTrack"

export function QuotaProgressBar(props: {
  item: WidgetQuotaItem
  style?: WidgetBarStyle
  compact?: boolean
  inline?: boolean
  barHeight?: number
  rowSpacing?: number
  hideLabel?: boolean
  showCountdown?: boolean
  titleFont?: number
  valueFont?: number
}) {
  const {
    item,
    style = "capsule",
    compact = false,
    inline = false,
    barHeight: customBarHeight,
    rowSpacing = compact ? 2 : 4,
    hideLabel = false,
    showCountdown = true,
    titleFont: customTitleFont,
    valueFont: customValueFont,
  } = props

  const metric = item.metric
  const percent = metric.kind === "quota" ? metric.percent : 0
  const barColor = remainingQuotaColor(percent)

  // 各额度刷新时间（直接显示在标题后面）
  const countdownText =
    showCountdown && (item.resetCountdownText || (item.resetsAt ? formatWidgetCountdown(item.resetsAt) : null))

  // 进度条高度可配置，默认更粗更饱满
  const barHeight = customBarHeight ?? (inline ? (compact ? 5 : 7) : compact ? 6.5 : 10)

  // 标题与数值字号统一解析
  const titleFontSize = customTitleFont ?? (compact ? 9.5 : 12)
  const valueFontSize = customValueFont ?? (compact ? 9.5 : 12)
  const countdownFontSize = customTitleFont ? Math.max(7.5, customTitleFont - 3) : (compact ? 7.5 : 9)

  // 提取剩余积分/配额/次数数值展示（过滤掉纯百分比类型或以 100 为总量的伪计数，防止出现多余的 100/100）
  const hasCount =
    item.remainingCount !== undefined &&
    item.unit !== "%" &&
    !(item.totalCount === 100 && (item.unit === "%" || !item.unit))

  const countStr = hasCount
    ? item.totalCount !== undefined
      ? `${item.remainingCount}/${item.totalCount}${compact ? "" : ` ${localize(item.unit || "积分")}`}`
      : `${item.remainingCount} ${localize(item.unit || "积分")}`.trim()
    : null

  if (metric.kind !== "quota") {
    return (
      <HStack alignment="center" spacing={6}
        frame={{ maxWidth: "infinity", height: inline ? barHeight + 6 : undefined }}>
        {!hideLabel ? (
          <Text font={titleFontSize} fontWeight="bold" foregroundStyle="label" lineLimit={1} minScaleFactor={0.78}>
            {item.name}
          </Text>
        ) : null}
        <Spacer minLength={0} />
        <Text font={valueFontSize} fontWeight="bold" monospacedDigit={true} lineLimit={1} minScaleFactor={0.72}
          foregroundStyle={metric.kind === "spend" ? "systemBlue" : metric.kind === "unavailable" ? "secondaryLabel" : "label"}>
          {metric.value}
        </Text>
      </HStack>
    )
  }
  const track = <WidgetProgressTrack percent={percent} height={barHeight} style={style} />
  const number = <WidgetProgressNumber value={metric.value} font={valueFontSize} color={barColor} style={style} inList />

  // 单行排版：[模型名称(可选)] [==== 剩余进度条 ====] [剩余百分比]
  if (inline) {
    return (
      <HStack alignment="center" spacing={6} frame={{ maxWidth: "infinity", height: barHeight + 8 }}>
        {!hideLabel ? (
          <Text
            font={titleFontSize}
            fontWeight="bold"
            foregroundStyle="label"
            lineLimit={1}
            frame={{ width: 68, alignment: "leading" }}
          >
            {item.name}
          </Text>
        ) : null}

        {track}

        <HStack alignment="center" spacing={3} frame={{ width: countStr ? 78 : 44, alignment: "trailing" }}>
          {countStr ? (
            <Text
              font={Math.max(7.5, valueFontSize * 0.85)}
              fontWeight="bold"
              foregroundStyle="secondaryLabel"
              monospaced={true}
              lineLimit={1}
            >
              {item.remainingCount ?? ""}
            </Text>
          ) : null}
          {number}
        </HStack>
      </HStack>
    )
  }

  // 双行标准排版：上方名称+刷新时间与剩余数值，下方加粗剩余进度条（铺满卡片全宽）

  return (
    <VStack alignment="leading" spacing={rowSpacing} frame={{ maxWidth: "infinity" }}>
      <HStack alignment="center" frame={{ maxWidth: "infinity" }}>
        {!hideLabel ? (
          <HStack alignment="center" spacing={4}>
            <Text
              font={titleFontSize}
              fontWeight="bold"
              foregroundStyle="label"
              lineLimit={1}
            >
              {item.name}
            </Text>
            {countdownText ? (
              <Text
                font={countdownFontSize}
                fontWeight="medium"
                foregroundStyle="secondaryLabel"
                lineLimit={1}
              >
                {localize(`⏱️ ${countdownText}`)}
              </Text>
            ) : null}
          </HStack>
        ) : null}
        <Spacer />
        <HStack alignment="center" spacing={4}>
          {countStr ? (
            <Text
              font={compact ? Math.max(8, valueFontSize * 0.88) : Math.max(9.5, valueFontSize * 0.88)}
              fontWeight="bold"
              foregroundStyle="secondaryLabel"
              monospaced={true}
              lineLimit={1}
            >
              {localize(countStr)}
            </Text>
          ) : null}
          {number}
        </HStack>
      </HStack>

      {track}
    </VStack>
  )
}
