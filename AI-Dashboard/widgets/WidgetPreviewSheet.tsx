import { getDashboardLanguage, localize } from "../utils/localization"
import {
  Button,
  Device,
  LabeledContent,
  HStack,
  NavigationStack,
  Picker,
  ScrollView,
  Text,
  useMemo,
  useState,
  VStack,
  Widget,
} from "scripting"
import { loadDashboardSettings } from "../utils/credential_store"
import { makeWidgetStyleSample } from "./style_sample"
import { loadWidgetRenderData } from "./data_source"
import { WidgetPreviewCard } from "./components/WidgetPreviewCard"
import { WidgetPreviewSizePicker, widgetPreviewFrame } from "./components/WidgetPreviewSizePicker"
import type { WidgetPreviewFamily } from "./components/WidgetPreviewSizePicker"
import { WidgetRootView } from "./WidgetRootView"
import { isNativeMac } from "../utils/platform"
import { MacPageContent } from "../components/MacPageLayout"

export function WidgetPreviewSheet(props: {
  embedded?: boolean
  navigationTransition?: { type: "zoom"; sourceID: string | number; namespace: any }
  onDismiss: () => void
}) {
  const { onDismiss } = props
  const [selectedFamily, setSelectedFamily] =
    useState<WidgetPreviewFamily>("systemSmall")
  const [previewMode, setPreviewMode] = useState<"auto" | "demo" | "sample">("sample")
  const language = getDashboardLanguage()
  const sampleStyle = loadDashboardSettings().widgetProgressStyle

  const data = useMemo(() => loadWidgetRenderData(previewMode !== "auto"), [previewMode, language])
  const useSample = previewMode === "sample"
  const previewData = useSample ? {
    ...data,
    accounts: [
      { ...makeWidgetStyleSample("codex"), progressStyle: sampleStyle },
      ...data.accounts.filter(({ provider }) => provider !== "codex"),
    ],
  } : data

  const useGlassPresentation =
    Number.parseInt(Device.systemVersion, 10) >= 26

  const frame = widgetPreviewFrame(selectedFamily, 32)

  const previewBody = (
    <VStack alignment="center" spacing={16} padding={{ horizontal: 16, vertical: 20 }}>
      <VStack alignment="leading" spacing={10} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <Text font="headline">{localize("预览选项")}</Text>
        <LabeledContent title={localize("小组件尺寸")}>
          <WidgetPreviewSizePicker value={selectedFamily} onChanged={setSelectedFamily} labelsHidden={true} />
        </LabeledContent>
        <Text font="subheadline" fontWeight="semibold">{localize("数据来源")}</Text>
        <Picker
          title={localize("数据来源")}
          value={previewMode}
          pickerStyle="segmented"
          onChanged={(val: string) => {
            if (val === "auto" || val === "demo" || val === "sample") setPreviewMode(val)
          }}
        >
          <Text tag="sample">{localize("样式示例")}</Text>
          <Text tag="auto">{localize("优先真实数据")}</Text>
          <Text tag="demo">{localize("模拟演示数据")}</Text>
        </Picker>
        <Text font="caption" foregroundStyle="secondaryLabel">
          {localize(useSample ? "样式示例" : previewMode === "auto"
            ? `已加载应用内配置数据 (${data.totalAccountsCount} 个账号在线)`
            : "正在展示高保真模拟多模型配额与钱包卡包")}
        </Text>
      </VStack>

      <Text font="headline" frame={{ maxWidth: "infinity", alignment: "leading" }}>{localize("小组件预览")}</Text>
      <WidgetPreviewCard {...frame}>
        <WidgetRootView data={previewData} family={selectedFamily} />
      </WidgetPreviewCard>

      <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <Text font="headline">{localize("小组件使用说明")}</Text>
        <Text font="caption2" foregroundStyle="secondaryLabel">
          {localize("• 真实桌面上长按小组件选择「编辑」，在「参数」中填入供应商标识（支持逗号分隔多个，如 codex, workbuddy）。")}
        </Text>
        <Text font="caption2" foregroundStyle="secondaryLabel">
          {localize("• 大号小组件统一采用 2 个中号卡片垂直拼接布局；未填参数默认拼接前两个，填入参数如 workbuddy 或 codex, workbuddy 则优先展示对应供应商（同供应商多账号如 WorkBuddy 会按序号自动合并展示 4 个账号）。")}
        </Text>
        <Text font="caption2" foregroundStyle="secondaryLabel">
          {localize("• 超大号小组件统一采用 3 个中号卡片垂直拼接布局；未填参数默认拼接前三个，填入参数则优先展示对应供应商（同供应商多账号如 WorkBuddy 会按序号自动合并展示 6 个账号）。")}
        </Text>
        <Text font="caption2" foregroundStyle="secondaryLabel">
          {localize("• 同一供应商多个单配额账号（如 WorkBuddy）：小号与中号合并前 2 个，大号合并前 4 个，超大号合并前 6 个，标题显示脱敏账号信息并合并进度条。")}
        </Text>
      </VStack>
    </VStack>
  )

  const content = (
    <ScrollView
      navigationTitle={localize("小组件效果预览")}
      navigationBarTitleDisplayMode="inline"
      presentationDragIndicator="visible"
      navigationTransition={props.navigationTransition}
      toolbar={{
        topBarLeading: props.embedded ? undefined : (
          <Button title={localize("关闭")} action={onDismiss} />
        ),
        topBarTrailing: (
          <HStack spacing={12}>
            <Button
              title={localize("系统预览")}
              systemImage="arrow.up.forward.app"
              action={() => {
                void Widget.preview({ family: selectedFamily })
              }}
            />
            {props.embedded ? <Button title={localize("完成")} action={onDismiss} /> : null}
          </HStack>
        ),
      }}
    >
      {isNativeMac ? <MacPageContent>{previewBody}</MacPageContent> : previewBody}
    </ScrollView>
  )

  if (props.embedded) {
    return content
  }

  return (
    <NavigationStack
      presentationBackground={useGlassPresentation ? "clear" : undefined}
    >
      {content}
    </NavigationStack>
  )
}
