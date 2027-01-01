import { TextField } from "scripting"
import { localize } from "../utils/localization"

export function WidgetParameterField({ value, onChanged }: {
  value: string
  onChanged: (value: string) => void
}) {
  return (
    <TextField
      title={localize("小组件参数")}
      prompt={localize("小组件参数（可选，如 cx1）")}
      value={value}
      textInputAutocapitalization="never"
      autocorrectionDisabled={true}
      onChanged={onChanged}
    />
  )
}
