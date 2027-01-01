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
  TextField,
  useMemo,
  useState,
  VStack,
  Widget,
} from "scripting"
import { loadDashboardSettings } from "../utils/credential_store"
import { effectiveWidgetStyle } from "../utils/widget_progress_style"
import { makeWidgetStyleSample } from "./style_sample"
import { loadWidgetRenderData, widgetCards } from "./data_source"
import { WidgetPreviewCard } from "./components/WidgetPreviewCard"
import { WidgetPreviewSizePicker, widgetPreviewFrame } from "./components/WidgetPreviewSizePicker"
import type { WidgetPreviewFamily } from "./components/WidgetPreviewSizePicker"
import { WidgetRootView } from "./WidgetRootView"
import { isNativeMac } from "../utils/platform"
import { MacPageContent } from "../components/MacPageLayout"

const parameterExamples: Record<WidgetPreviewFamily, string> = {
  systemSmall: "cx1",
  systemMedium: "codex, copilot",
  systemLarge: "cx1, wb1, copilot, deepseek",
  systemExtraLargePortrait: "cx1, wb1, copilot, deepseek, claude, cursor",
}

export function WidgetPreviewSheet(props: {
  embedded?: boolean
  navigationTransition?: { type: "zoom"; sourceID: string | number; namespace: any }
  onDismiss: () => void
}) {
  const { onDismiss } = props
  const [selectedFamily, setSelectedFamily] =
    useState<WidgetPreviewFamily>("systemSmall")
  const [previewMode, setPreviewMode] = useState<"auto" | "demo" | "sample">("sample")
  const [parameterInput, setParameterInput] = useState("")
  const parameter = parameterInput.trim()
  const language = getDashboardLanguage()
  const settings = loadDashboardSettings()
  const sampleStyle = parameter ? effectiveWidgetStyle(settings, "codex") : settings.widgetProgressStyle

  const data = useMemo(() => loadWidgetRenderData(previewMode !== "auto", "preview"), [previewMode, language])
  const useSample = previewMode === "sample"
  const sample = useSample ? makeWidgetStyleSample("codex") : undefined
  const accounts = sample ? [
    { ...sample, widgetParameter: "cx1", progressStyle: sampleStyle },
    ...data.accounts.filter(a => a.provider !== "codex" || (parameter && a.widgetParameter !== "cx1")),
  ] : data.accounts
  const previewData = {
    ...data,
    hasWidgetParameter: Boolean(parameter),
    accounts: widgetCards(accounts, parameter, selectedFamily, data.widgetPrivacyEnabled),
  }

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
        <VStack alignment="leading" spacing={4}>
          <Text font="subheadline" fontWeight="semibold">{localize("小组件参数")}</Text>
          <TextField title={localize("小组件参数")}
            prompt={parameterExamples[selectedFamily]}
            textInputAutocapitalization="never" autocorrectionDisabled={true}
            value={parameterInput} onChanged={setParameterInput} />
          <Text font="caption" foregroundStyle="secondaryLabel">
            {localize("可填账号参数或供应商 ID，用逗号分隔。预览自己的账号请选择「优先真实数据」。")}
          </Text>
        </VStack>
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
          {localize("• 为账号设置唯一参数，如 cx1、cx2。预览不会修改桌面小组件的参数。")}
        </Text>
        <Text font="caption2" foregroundStyle="secondaryLabel">
          {localize("• 小号显示一张卡。中号可并排显示两个不同供应商，如 codex,copilot。")}
        </Text>
        <Text font="caption2" foregroundStyle="secondaryLabel">
          {localize("• 大号最多 4 张卡，特大号最多 6 张。按参数顺序排列，可用 cx2,cx1 指定同一供应商的两个账号。")}
        </Text>
        <Text font="caption2" foregroundStyle="secondaryLabel">
          {localize("• 留空或使用供应商 ID 时，单额度账号可自动合并。刷新合并卡会更新卡内的两个账号。")}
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
                void Widget.preview({
                  family: selectedFamily,
                  parameters: parameter ? { options: { [parameter]: JSON.stringify(parameter) }, default: parameter } : undefined,
                })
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
