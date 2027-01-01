import {
  Button,
  Device,
  Markdown,
  NavigationStack,
  ScrollView,
  type MarkdownProps,
  type PresentationDetent,
} from "scripting"
import { getDashboardLanguage, localize } from "../utils/localization"
import { widgetGuideMarkdown } from "../widgets/guide"

export function WidgetGuideSheet(props: {
  theme?: MarkdownProps["theme"]
  detents?: PresentationDetent[]
  embedded?: boolean
  navigationTransition?: { type: "zoom"; sourceID: string | number; namespace: any }
  onDismiss: () => void
}) {
  const useGlassPresentation =
    Number.parseInt(Device.systemVersion, 10) >= 26

  const content = (
    <ScrollView
      tint="systemIndigo"
      background="clear"
      scrollContentBackground="hidden"
      navigationTitle={localize("小组件使用说明")}
      navigationBarTitleDisplayMode="inline"
      toolbarBackgroundVisibility="hidden"
      presentationDragIndicator="visible"
      presentationDetents={props.detents ?? ["large"]}
      presentationBackground={useGlassPresentation ? "clear" : undefined}
      navigationTransition={props.navigationTransition}
      padding={{ top: 20, leading: 18, bottom: 20, trailing: 18 }}
      toolbar={{
        topBarTrailing: (
          <Button
            title={localize("完成")}
            action={props.onDismiss}
          />
        ),
      }}
    >
      <Markdown
        content={widgetGuideMarkdown[getDashboardLanguage()]}
        theme={props.theme ?? "basic"}
        useDefaultHighlighterTheme={true}
        scrollable={false}
        background="clear"
      />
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
