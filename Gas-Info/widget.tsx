import {
  Chart,
  HStack,
  Image,
  LineCategoryChart,
  Script,
  Spacer,
  Text,
  VStack,
  Widget,
} from "scripting"
import { fetchOilPriceHistory, fetchOilPrices, matchProvince } from "./src/service"
import {
  getLastAutoProvinceName,
  getLocationMode,
  getManualProvinceName,
  getOilPriceSource,
  getPreferredFuel,
  setLastAutoProvinceName,
} from "./src/settings"
import {
  FUELS,
  FuelCode,
  OilPriceData,
  OilPriceTrendData,
  ProvincePrice,
  formatFuelPrice,
  fuelMeta,
  isValidFuelPrice,
} from "./src/types"

type WidgetData = {
  data: OilPriceData
  province: ProvincePrice
  preferred: FuelCode
  trend: OilPriceTrendData | null
}

type WidgetScale = {
  value: number
}

const LIGHT_WIDGET_BG = "#F08A24"
const DARK_WIDGET_BG = "#151518"
const TEXT_PRIMARY = "white"
const TEXT_SECONDARY = "rgba(255,255,255,0.72)"
const TEXT_MUTED = "rgba(255,255,255,0.58)"
const CHIP_BG = "rgba(255,255,255,0.17)"

/** 中号组件趋势图四色，与首页趋势卡片一致。 */
const TREND_COLORS = {
  "92": "#F5A623",
  "95": "#E85D3F",
  "98": "#4A90E2",
  "0": "#49A078",
} as const

function nextDailyReloadPolicy() {
  const next = new Date()
  next.setDate(next.getDate() + 1)
  next.setHours(0, 15, 0, 0)
  return { policy: "after" as const, date: next }
}

async function resolveWidgetData(): Promise<WidgetData> {
  const data = await fetchOilPrices()
  const preferred = getPreferredFuel()
  const mode = getLocationMode()
  const manualProvinceName = getManualProvinceName()

  if (mode === "manual") {
    const province =
      matchProvince(data.provinces, manualProvinceName) ?? data.provinces[0]
    return { data, province, preferred, trend: await loadTrend(province) }
  }

  const locatedProvinceName = await locateProvinceName()
  const locatedProvince = matchProvince(data.provinces, locatedProvinceName)
  if (locatedProvince) {
    setLastAutoProvinceName(locatedProvince.province)
    return {
      data,
      province: locatedProvince,
      preferred,
      trend: await loadTrend(locatedProvince),
    }
  }

  const cachedProvince = matchProvince(
    data.provinces,
    getLastAutoProvinceName()
  )
  const province = cachedProvince ?? data.provinces[0]

  return { data, province, preferred, trend: await loadTrend(province) }
}

/** 历史趋势只在部分数据源可用，失败时不影响主数据展示。 */
async function loadTrend(
  province: ProvincePrice
): Promise<OilPriceTrendData | null> {
  try {
    const trend = await fetchOilPriceHistory(
      province.province,
      getOilPriceSource()
    )
    return trend.points.length ? trend : null
  } catch {
    return null
  }
}

async function locateProvinceName(): Promise<string | null> {
  try {
    if (!Location.isAuthorizedForWidgetUpdates) {
      return null
    }
    const loc =
      (await Location.requestCurrent({ forceRequest: true }).catch(
        () => null
      )) ?? (await Location.requestCurrent().catch(() => null))
    if (!loc) {
      return null
    }
    const placemarks = await Location.reverseGeocode({
      latitude: loc.latitude,
      longitude: loc.longitude,
      locale: "zh-CN",
    })
    return placemarks?.[0]?.administrativeArea ?? null
  } catch {
    return null
  }
}

function WidgetRoot({ resolved }: { resolved: WidgetData }) {
  const transparent = Widget.isTransparentBackground
  const size = Widget.displaySize

  if (Widget.family === "systemMedium") {
    return (
      <MediumOilWidget
        resolved={resolved}
        transparent={transparent}
        scale={widgetScale(329, 155)}
      />
    )
  }
  if (Widget.family === "systemLarge" || Widget.family === "systemExtraLarge") {
    return (
      <LargeOilWidget
        resolved={resolved}
        transparent={transparent}
        scale={widgetScale(329, Math.max(300, size.height))}
      />
    )
  }
  return (
    <SmallOilWidget
      resolved={resolved}
      transparent={transparent}
      scale={widgetScale(158, 158)}
    />
  )
}

function widgetScale(baseWidth: number, baseHeight: number): WidgetScale {
  const width = Widget.displaySize.width
  const height = Widget.displaySize.height
  const value = Math.min(width / baseWidth, height / baseHeight, 1)
  return { value: Math.max(0.72, value) }
}

function s(scale: WidgetScale, value: number): number {
  return Math.round(value * scale.value)
}

function Shell({
  children,
  padding,
  transparent,
  radius,
}: {
  children: any
  padding: { horizontal: number; vertical: number }
  transparent: boolean
  radius: number
}) {
  return (
    <VStack
      spacing={0}
      contentMargins={0}
      containerShape={{ type: "rect", cornerRadius: radius, style: "continuous" }}
      clipShape={{ type: "rect", cornerRadius: radius, style: "continuous" }}
      frame={{
        width: Widget.displaySize.width,
        height: Widget.displaySize.height,
      }}
      widgetBackground={
        transparent
          ? undefined
          : {
              style: { light: LIGHT_WIDGET_BG, dark: DARK_WIDGET_BG },
              shape: { type: "rect", cornerRadius: radius, style: "continuous" },
            }
      }
    >
      <VStack
        spacing={0}
        padding={padding}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      >
        {children}
      </VStack>
    </VStack>
  )
}

function TopLine({
  province,
  date,
  compact,
  scale,
}: {
  province: string
  date: string
  compact?: boolean
  scale: WidgetScale
}) {
  return (
    <HStack frame={{ maxWidth: "infinity" }}>
      <Image
        systemName="location.fill"
        font={compact ? s(scale, 11) : s(scale, 15)}
        foregroundStyle={TEXT_PRIMARY}
      />
      <Text
        font={compact ? s(scale, 13) : s(scale, 19)}
        fontWeight="bold"
        foregroundStyle={TEXT_PRIMARY}
        lineLimit={1}
      >
        {province}
      </Text>
      <Spacer />
      <Text
        font={compact ? s(scale, 10) : s(scale, 14)}
        foregroundStyle={TEXT_SECONDARY}
        lineLimit={1}
      >
        {compact ? date : `更新于: ${date}`}
      </Text>
    </HStack>
  )
}

function PriceLine({
  code,
  price,
  mode,
  scale,
}: {
  code: FuelCode
  price: number
  mode: "large" | "small"
  scale: WidgetScale
}) {
  const meta = fuelMeta(code)
  const hasPrice = isValidFuelPrice(price)
  if (mode === "large") {
    return (
      <VStack
        spacing={s(scale, 6)}
        frame={{ maxWidth: "infinity", alignment: "center" as any }}
      >
        <Text
          font={s(scale, 23)}
          foregroundStyle={TEXT_SECONDARY}
          lineLimit={1}
        >
          {meta.fullName}(元/升)
        </Text>
        <HStack alignment="firstTextBaseline" spacing={0}>
          {hasPrice ? (
            <Text
              font={s(scale, 44)}
              fontWeight="bold"
              foregroundStyle={TEXT_PRIMARY}
            >
              ¥
            </Text>
          ) : null}
          <Text
            font={s(scale, 86)}
            fontWeight="bold"
            foregroundStyle={TEXT_PRIMARY}
            monospacedDigit
          >
            {formatFuelPrice(price)}
          </Text>
        </HStack>
      </VStack>
    )
  }

  return (
    <VStack spacing={mode === "small" ? s(scale, 1) : s(scale, 4)}>
      <Text
        font={s(scale, 14)}
        foregroundStyle={TEXT_SECONDARY}
        lineLimit={1}
      >
        {mode === "small" ? meta.fullName : `${meta.fullName}(元/升)`}
      </Text>
      <HStack alignment="firstTextBaseline" spacing={0}>
        {hasPrice ? (
          <Text
            font={s(scale, 22)}
            fontWeight="bold"
            foregroundStyle={TEXT_PRIMARY}
          >
            ¥
          </Text>
        ) : null}
        <Text
          font={s(scale, 38)}
          fontWeight="bold"
          foregroundStyle={TEXT_PRIMARY}
          monospacedDigit
        >
          {formatFuelPrice(price)}
        </Text>
      </HStack>
    </VStack>
  )
}

function FuelChip({
  code,
  price,
  transparent,
  compact,
  scale,
}: {
  code: FuelCode
  price: number
  transparent: boolean
  compact?: boolean
  scale: WidgetScale
}) {
  const meta = fuelMeta(code)
  const content = (
    <VStack spacing={compact ? 0 : s(scale, 4)}>
      <Text
        font={compact ? s(scale, 10) : s(scale, 16)}
        foregroundStyle={TEXT_SECONDARY}
        lineLimit={1}
      >
        {meta.label}
      </Text>
      <Text
        font={compact ? s(scale, 12) : s(scale, 24)}
        fontWeight="bold"
        foregroundStyle={TEXT_PRIMARY}
        lineLimit={1}
        monospacedDigit
      >
        {formatFuelPrice(price, { currency: true })}
      </Text>
    </VStack>
  )

  return (
    <VStack
      frame={{
        maxWidth: "infinity",
        height: compact ? s(scale, 32) : s(scale, 66),
      }}
      padding={{
        horizontal: compact ? s(scale, 2) : s(scale, 6),
        vertical: compact ? s(scale, 4) : s(scale, 10),
      }}
      widgetBackground={
        transparent
          ? undefined
          : {
              style: CHIP_BG,
              shape: {
                type: "rect",
                cornerRadius: compact ? s(scale, 8) : s(scale, 12),
                style: "continuous",
              },
            }
      }
    >
      {content}
    </VStack>
  )
}

function OtherFuelChips({
  province,
  preferred,
  transparent,
  compact,
  scale,
}: {
  province: ProvincePrice
  preferred: FuelCode
  transparent: boolean
  compact?: boolean
  scale: WidgetScale
}) {
  const others = FUELS.filter(f => f.code !== preferred)
  return (
    <HStack spacing={compact ? s(scale, 4) : s(scale, 8)} frame={{ maxWidth: "infinity" }}>
      {others.map(f => (
        <FuelChip
          code={f.code}
          price={province.prices[f.code]}
          transparent={transparent}
          compact={compact}
          scale={scale}
        />
      ))}
    </HStack>
  )
}

function ForecastBlock({
  data,
  scale,
}: {
  data: OilPriceData
  scale: WidgetScale
}) {
  const forecast = data.forecast
  const primary = `下次调价 ${forecast.nextAdjustText} 剩${forecast.remainingDays}天`

  return (
    <VStack spacing={s(scale, 1)} frame={{ maxWidth: "infinity" }}>
      <HStack spacing={s(scale, 4)} frame={{ maxWidth: "infinity", alignment: "center" as any }}>
        <Text
          font={s(scale, 8)}
          fontWeight="semibold"
          foregroundStyle={TEXT_SECONDARY}
          lineLimit={1}
          multilineTextAlignment="center"
        >
          {primary}
        </Text>
      </HStack>
    </VStack>
  )
}

function LargeForecastBlock({
  data,
  scale,
}: {
  data: OilPriceData
  scale: WidgetScale
}) {
  const forecast = data.forecast
  const estimate = forecast.perTon
    ? `预计${forecast.direction}${forecast.perTon}元/吨`
    : forecast.sourceText
  const perLiter = forecast.perLiterRange
    ? `折合每升${forecast.perLiterRange}`
    : ""

  return (
    <VStack spacing={s(scale, 3)} frame={{ maxWidth: "infinity" }}>
      <HStack
        spacing={s(scale, 4)}
        frame={{ maxWidth: "infinity", alignment: "center" as any }}
      >
        <Image
          systemName="calendar.badge.clock"
          font={s(scale, 12)}
          foregroundStyle={TEXT_SECONDARY}
        />
        <Text
          font={s(scale, 13)}
          fontWeight="semibold"
          foregroundStyle={TEXT_SECONDARY}
          lineLimit={1}
          multilineTextAlignment="center"
        >
          下次调价: {forecast.nextAdjustText}
        </Text>
      </HStack>
      <Text
        font={s(scale, 13)}
        fontWeight="semibold"
        foregroundStyle={TEXT_SECONDARY}
        lineLimit={1}
        multilineTextAlignment="center"
        frame={{ maxWidth: "infinity" }}
      >
        剩余 {forecast.remainingDays} 天
      </Text>
      <Text
        font={s(scale, 12)}
        foregroundStyle={TEXT_MUTED}
        lineLimit={1}
        multilineTextAlignment="center"
        frame={{ maxWidth: "infinity" }}
      >
        {estimate}
      </Text>
      {perLiter ? (
        <Text
          font={s(scale, 11)}
          foregroundStyle={TEXT_MUTED}
          lineLimit={1}
          multilineTextAlignment="center"
          frame={{ maxWidth: "infinity" }}
        >
          {perLiter}
        </Text>
      ) : null}
    </VStack>
  )
}

function SmallOilWidget({
  resolved,
  transparent,
  scale,
}: {
  resolved: WidgetData
  transparent: boolean
  scale: WidgetScale
}) {
  const { data, province, preferred } = resolved
  return (
    <Shell
      padding={{ horizontal: s(scale, 10), vertical: s(scale, 9) }}
      transparent={transparent}
      radius={s(scale, 22)}
    >
      <VStack spacing={s(scale, 3)} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      <TopLine
        province={province.province}
        date={province.updatedAt}
        compact
        scale={scale}
      />
      <PriceLine
        code={preferred}
        price={province.prices[preferred]}
        mode="small"
        scale={scale}
      />
      <OtherFuelChips
        province={province}
        preferred={preferred}
        transparent={transparent}
        compact
        scale={scale}
      />
      <ForecastBlock data={data} scale={scale} />
      </VStack>
    </Shell>
  )
}

function trendDateLabel(date: string): string {
  const parts = date.split("-")
  return parts.length === 3
    ? `${Number(parts[1])}/${Number(parts[2])}`
    : date
}

/** 中号右侧趋势折线：四色分线，Y 轴不从 0 开始。 */
function MediumTrendChart({
  trend,
  scale,
}: {
  trend: OilPriceTrendData
  scale: WidgetScale
}) {
  const points = trend.points.filter(p =>
    FUELS.some(f => isValidFuelPrice(p.prices[f.code]))
  )
  // 中号宽度有限，只画最近 5 个调价点，避免 X 轴标签重叠。
  const recent = points.slice(-5)
  const marks = recent.flatMap(point =>
    FUELS.flatMap(fuel => {
      const price = point.prices[fuel.code]
      return isValidFuelPrice(price)
        ? [
            {
              label: trendDateLabel(point.date),
              value: price,
              category: fuel.label,
              interpolationMethod: "linear" as const,
              symbolSize: 0,
              lineStyle: { lineWidth: 2 },
            },
          ]
        : []
    })
  )

  const values = recent.flatMap(p =>
    FUELS.map(f => p.prices[f.code]).filter(isValidFuelPrice)
  )
  if (!values.length) {
    return (
      <VStack
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        alignment="center"
      >
        <Text font={s(scale, 10)} foregroundStyle={TEXT_MUTED} lineLimit={1}>
          暂无趋势数据
        </Text>
      </VStack>
    )
  }

  const low = Math.min(...values)
  const high = Math.max(...values)
  // 以 0.5 为步长、向外取整到刻度边界，确保自动刻度覆盖全部数据，折线不会画出刻度区。
  const scaleFrom = Math.floor(low * 2) / 2
  const scaleTo = Math.ceil(high * 2) / 2
  const ticks: number[] = []
  for (let v = scaleFrom; v <= scaleTo + 1e-9; v += 0.5) {
    ticks.push(Number(v.toFixed(1)))
  }

  return (
    <Chart
      chartXAxis={{
        valueLabel: { format: "number" },
        gridLine: { stroke: { lineWidth: 1, dash: [2, 3] } },
        tick: false,
      }}
      chartYAxis={{
        values: { type: "values", values: ticks },
        valueLabel: { format: "number" },
        gridLine: false,
        tick: false,
      }}
      chartLegend="hidden"
      chartYScale={{ from: scaleFrom, to: scaleTo }}
      chartForegroundStyleScale={{
        "92号": TREND_COLORS["92"],
        "95号": TREND_COLORS["95"],
        "98号": TREND_COLORS["98"],
        "0号柴油": TREND_COLORS["0"],
      } as any}
      frame={{ maxWidth: "infinity", height: s(scale, 104) }}
    >
      <LineCategoryChart labelOnYAxis={false} marks={marks} />
    </Chart>
  )
}

function MediumOilWidget({
  resolved,
  transparent,
  scale,
}: {
  resolved: WidgetData
  transparent: boolean
  scale: WidgetScale
}) {
  const { data, province, preferred, trend } = resolved
  const forecast = data.forecast
  const adjustText = forecast.perTon
    ? `预计${forecast.direction}${forecast.perTon}元/吨`
    : forecast.sourceText
  const footer = `${forecast.nextAdjustText} 调价 · 剩 ${forecast.remainingDays} 天 · ${adjustText}`

  return (
    <Shell
      padding={{ horizontal: s(scale, 12), vertical: s(scale, 9) }}
      transparent={transparent}
      radius={s(scale, 24)}
    >
      <VStack
        spacing={0}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      >
        <HStack frame={{ maxWidth: "infinity" }}>
          <Image
            systemName="location.fill"
            font={s(scale, 8)}
            foregroundStyle={TEXT_PRIMARY}
          />
          <Text
            font={s(scale, 10)}
            fontWeight="bold"
            foregroundStyle={TEXT_PRIMARY}
            padding={{ leading: s(scale, 2) }}
            lineLimit={1}
          >
            {province.province}
          </Text>
          <Spacer />
          <Text font={s(scale, 8)} foregroundStyle={TEXT_MUTED} lineLimit={1}>
            近 30 日 · {province.updatedAt} 更新
          </Text>
        </HStack>

        <HStack
          spacing={s(scale, 8)}
          padding={{ top: s(scale, 4) }}
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          alignment="top"
        >
          <VStack
            spacing={0}
            frame={{ width: s(scale, 96), maxHeight: "infinity" }}
            alignment="leading"
          >
            {FUELS.map(fuel => {
              const active = fuel.code === preferred
              const content = (
                <HStack
                  spacing={s(scale, 4)}
                  frame={{ maxWidth: "infinity" }}
                  alignment="center"
                >
                  <VStack
                    spacing={0}
                    frame={{
                      width: s(scale, 3),
                      height: s(scale, active ? 15 : 13),
                    }}
                    background={{
                      style: TREND_COLORS[fuel.code],
                      shape: { type: "rect", cornerRadius: s(scale, 2) },
                    }}
                  />
                  <Text
                    font={s(scale, 8)}
                    foregroundStyle={active ? TEXT_PRIMARY : TEXT_MUTED}
                    lineLimit={1}
                    minScaleFactor={0.8}
                  >
                    {fuel.label}
                  </Text>
                  <Spacer />
                  <Text
                    font={s(scale, active ? 16 : 15)}
                    fontWeight="bold"
                    foregroundStyle={TEXT_PRIMARY}
                    monospacedDigit
                    lineLimit={1}
                  >
                    {formatFuelPrice(province.prices[fuel.code])}
                  </Text>
                </HStack>
              )
              if (!active) {
                return (
                  <HStack
                    key={fuel.code}
                    spacing={0}
                    frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
                    alignment="center"
                    padding={{
                      leading: s(scale, 4),
                      trailing: s(scale, 4),
                    }}
                  >
                    {content}
                  </HStack>
                )
              }
              return (
                <VStack
                  key={fuel.code}
                  spacing={0}
                  frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
                  alignment="center"
                  padding={{
                    horizontal: s(scale, 4),
                    vertical: s(scale, 3),
                  }}
                  border={{ style: TREND_COLORS[fuel.code], width: 1 }}
                  clipShape={{
                    type: "rect",
                    cornerRadius: s(scale, 7),
                    style: "continuous",
                  }}
                >
                  {content}
                </VStack>
              )
            })}
          </VStack>

          <VStack
            spacing={0}
            frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
          >
            {trend ? (
              <MediumTrendChart trend={trend} scale={scale} />
            ) : (
              <VStack
                frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
                alignment="center"
              >
                <Text
                  font={s(scale, 10)}
                  foregroundStyle={TEXT_MUTED}
                  lineLimit={1}
                >
                  暂无趋势数据
                </Text>
              </VStack>
            )}
          </VStack>
        </HStack>

        <HStack
          spacing={s(scale, 4)}
          padding={{ top: s(scale, 6) }}
          frame={{ maxWidth: "infinity", alignment: "center" as any }}
          alignment="center"
        >
          <Image
            systemName="clock.fill"
            font={s(scale, 8)}
            foregroundStyle={TREND_COLORS["92"]}
          />
          <Text
            font={s(scale, 8)}
            fontWeight="semibold"
            foregroundStyle={TEXT_SECONDARY}
            lineLimit={1}
          >
            {footer}
          </Text>
        </HStack>
      </VStack>
    </Shell>
  )
}

function LargeOilWidget({
  resolved,
  transparent,
  scale,
}: {
  resolved: WidgetData
  transparent: boolean
  scale: WidgetScale
}) {
  const { data, province, preferred } = resolved
  return (
    <Shell
      padding={{ horizontal: s(scale, 18), vertical: s(scale, 18) }}
      transparent={transparent}
      radius={s(scale, 28)}
    >
      <VStack spacing={0} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <TopLine province={province.province} date={province.updatedAt} scale={scale} />
        <Spacer />
        <PriceLine
          code={preferred}
          price={province.prices[preferred]}
          mode="large"
          scale={scale}
        />
        <Spacer />
        <OtherFuelChips
          province={province}
          preferred={preferred}
          transparent={transparent}
          scale={scale}
        />
        <Spacer />
        <LargeForecastBlock data={data} scale={scale} />
      </VStack>
    </Shell>
  )
}

async function run() {
  try {
    const resolved = await resolveWidgetData()
    Widget.present(<WidgetRoot resolved={resolved} />, {
      reloadPolicy: nextDailyReloadPolicy(),
    })
  } catch (e) {
    Widget.present(
      <Shell
        padding={{ horizontal: 16, vertical: 16 }}
        transparent={Widget.isTransparentBackground}
        radius={24}
      >
        <Text font={16} fontWeight="semibold" foregroundStyle={TEXT_PRIMARY}>
          油价数据加载失败
        </Text>
        <Text font={12} foregroundStyle={TEXT_SECONDARY} padding={{ top: 8 }}>
          {e instanceof Error ? e.message : "请打开脚本手动刷新一次"}
        </Text>
      </Shell>,
      { reloadPolicy: nextDailyReloadPolicy() }
    )
  }
  Script.exit()
}

void run()
