import { EmptyView, Section, Text, useState, VStack } from "scripting"
import type { ProviderId, QuotaSnapshot, SubscriptionAccount } from "../models/types"
import { loadDashboardSettings } from "../utils/credential_store"
import { localize } from "../utils/localization"
import type { WidgetStyleSelection } from "../utils/widget_progress_style"
import { WidgetProgressStylePicker } from "../widgets/components/WidgetProgressStylePicker"
import { WidgetPreviewCard } from "../widgets/components/WidgetPreviewCard"
import { makeWidgetStyleSample } from "../widgets/style_sample"
import { WidgetPreviewSizePicker, widgetPreviewFrame } from "../widgets/components/WidgetPreviewSizePicker"
import type { WidgetPreviewFamily } from "../widgets/components/WidgetPreviewSizePicker"
import { WidgetRootView } from "../widgets/WidgetRootView"
import { buildWidgetAccountData } from "../widgets/data_source"

export function useProviderWidgetStyleDraft(provider: ProviderId) {
  const [styles] = useState(() => loadDashboardSettings().widgetProviderProgressStyles)
  const [drafts, setDrafts] = useState<Partial<Record<ProviderId, WidgetStyleSelection>>>({})
  const [previewFamily, setPreviewFamily] = useState<WidgetPreviewFamily>("systemSmall")
  const saved = styles?.[provider] ?? "inherit"
  const value = drafts[provider] ?? saved
  return {
    value,
    change: value === saved ? undefined : value,
    previewFamily,
    setPreviewFamily,
    onChanged: (next: WidgetStyleSelection) => setDrafts((current) => ({ ...current, [provider]: next })),
  }
}

export function ProviderWidgetStyleSection({ value, onChanged, previewFamily, onPreviewFamilyChanged }: {
  value: WidgetStyleSelection
  onChanged: (choice: WidgetStyleSelection) => void
  previewFamily: WidgetPreviewFamily
  onPreviewFamilyChanged: (family: WidgetPreviewFamily) => void
}) {
  return (
    <Section
      header={<Text>{localize("桌面小组件")}</Text>}
      footer={<Text>{localize("此样式适用于该供应商的所有账号。")}</Text>}
    >
      <WidgetProgressStylePicker value={value} onChanged={onChanged} allowInherit={true} />
      <WidgetPreviewSizePicker value={previewFamily} onChanged={onPreviewFamilyChanged} />
    </Section>
  )
}

export function ProviderWidgetPreviewSection(props: {
  value: WidgetStyleSelection
  family: WidgetPreviewFamily
} & (
  | { provider: ProviderId }
  | { account: SubscriptionAccount; snapshot?: QuotaSnapshot; isDemoMode: boolean }
)) {
  const { value, family } = props
  const [{ widgetProgressStyle, widgetQuotaAdaptTransparent }] = useState(loadDashboardSettings)
  const previewAccount = "account" in props
    ? buildWidgetAccountData(props.account, props.snapshot ?? null)
    : makeWidgetStyleSample(props.provider)
  const caption = "account" in props
    ? localize(props.isDemoMode ? "模拟演示数据" : "账号数据")
    : localize("样式示例")
  const frame = widgetPreviewFrame(family, 48)
  const data = {
    accounts: [{
      ...previewAccount,
      progressStyle: value === "inherit" ? widgetProgressStyle : value,
    }],
    widgetQuotaAdaptTransparent,
  }

  return (
    <Section header={<Text>{localize("小组件预览")}</Text>}>
      <VStack
        alignment="center"
        spacing={6}
        padding={{ top: 6, bottom: 4 }}
        frame={{ maxWidth: "infinity", alignment: "center" }}
        listRowInsets={0}
        listRowBackground={<EmptyView />}
      >
        <WidgetPreviewCard {...frame}>
          <WidgetRootView data={data} family={family} preview={true} />
        </WidgetPreviewCard>
        <Text font="caption" foregroundStyle="secondaryLabel">{caption}</Text>
      </VStack>
    </Section>
  )
}
