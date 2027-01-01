import { localize } from "../../utils/localization"
import {
  Divider,
  Image,
  Spacer,
  Text,
  VStack,
} from "scripting"
import { MediumAccountCard, widgetCardGrid } from "./MediumWidgetView"
import type { WidgetViewData } from "../types"

export function LargeWidgetView({ data, preview, rows }: {
  data: WidgetViewData
  preview?: boolean
  rows: 2 | 3
}) {
  const { accounts, lastUpdatedAt } = data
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
        <Spacer />
        <Text font="caption2" foregroundStyle="secondaryLabel">
          {localize(data.hasWidgetParameter ? "未匹配到账号，请检查小组件参数" : "暂未配置监控账号，请在应用内添加供应商")}</Text>
      </VStack>
    )
  }

  const adaptTransparent = data.widgetQuotaAdaptTransparent
  if (data.hasWidgetParameter && accounts.length > rows) {
    return widgetCardGrid({ accounts, lastUpdatedAt, adaptTransparent, preview }, rows)
  }

  return (
    <VStack
      alignment="leading"
      spacing={0}
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      widgetURL={preview ? undefined : "ai-dashboard://overview"}
    >
      {accounts.slice(0, rows).flatMap((account, index) => {
        const card = (
          <MediumAccountCard key={account.id} account={account} heightMode="normal"
            placement={accounts.length > 1 ? "stack" : undefined}
            lastUpdatedAt={index === 0 ? lastUpdatedAt : undefined} showUpdatedAt={index === 0}
            adaptTransparent={adaptTransparent} preview={preview} />
        )
        return index === 0 ? [card] : [<Divider key={`divider-${account.id}`} />, card]
      })}
    </VStack>
  )
}
