import { Widget } from "scripting"
import type { WidgetViewData } from "./types"
import { ExtraLargeWidgetView } from "./views/ExtraLargeWidgetView"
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

  switch (family) {
    case "systemMedium":
      return (
        <MediumWidgetView
          accounts={data.accounts}
          lastUpdatedAt={data.lastUpdatedAt}
          adaptTransparent={data.widgetQuotaAdaptTransparent ?? data.widgetConnectionAdaptTransparent}
          preview={preview}
        />
      )

    case "systemLarge":
      return <LargeWidgetView data={data} preview={preview} />

    case "systemExtraLarge":
    case "systemExtraLargePortrait":
      return <ExtraLargeWidgetView data={data} preview={preview} />

    default:
      return (
        <SmallWidgetView
          account={data.accounts[0]}
          lastUpdatedAt={data.lastUpdatedAt}
          adaptTransparent={data.widgetQuotaAdaptTransparent ?? data.widgetConnectionAdaptTransparent}
          preview={preview}
        />
      )
  }
}
