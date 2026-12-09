import { Picker, Text } from "scripting"
import { localize } from "../../utils/localization"
import { isWidgetProgressStyle, widgetProgressStyles } from "../../utils/widget_progress_style"
import type { WidgetStyleSelection } from "../../utils/widget_progress_style"

export function WidgetProgressStylePicker({ value, onChanged, allowInherit = false }: {
  value: WidgetStyleSelection
  onChanged: (choice: WidgetStyleSelection) => void
  allowInherit?: boolean
}) {
  return (
    <Picker title={localize("小组件进度样式")} systemImage="chart.bar.xaxis" pickerStyle="menu" value={value}
      onChanged={(next: string) => {
        if (isWidgetProgressStyle(next) || (allowInherit && next === "inherit")) onChanged(next)
      }}>
      {allowInherit ? <Text tag="inherit">{localize("跟随全局")}</Text> : null}
      {Object.entries(widgetProgressStyles).map(([style, label]) => (
        <Text key={style} tag={style}>{localize(label)}</Text>
      ))}
    </Picker>
  )
}
