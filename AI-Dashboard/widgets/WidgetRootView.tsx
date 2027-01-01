import { Widget } from "scripting"
import type { WidgetViewData } from "./types"
import { widgetStackRows } from "./card_layout"
import { LargeWidgetView } from "./views/LargeWidgetView"
import { MediumWidgetView } from "./views/MediumWidgetView"
import { SmallWidgetView } from "./views/SmallWidgetView"

export function WidgetRootView(props: {
  data: WidgetViewData
  family?: string
  preview?: boolean
}) {
  const { data, preview } = props
  const family = props.family || Widget.family

  const rows = widgetStackRows(family)
  if (rows) return <LargeWidgetView data={data} rows={rows} preview={preview} />

  const common = {
    hasWidgetParameter: data.hasWidgetParameter,
    lastUpdatedAt: data.lastUpdatedAt,
    adaptTransparent: data.widgetQuotaAdaptTransparent,
    preview,
  }
  return family === "systemMedium"
    ? <MediumWidgetView accounts={data.accounts} {...common} />
    : <SmallWidgetView account={data.accounts[0]} {...common} />
}
