import { Picker, Text, useMemo } from "scripting"
import { AUTO_LANGUAGE, LANGUAGE_OPTIONS } from "../constants"
import { sourceLanguageLabel } from "../utils/language_labels"

export function LanguagePicker(props: {
  source?: boolean
  compact?: boolean
  value: string
  onChanged: (value: string) => void
}) {
  const title = props.source ? "源语言" : "目标语言"
  const options = useMemo(() => {
    const languages = props.source ? [AUTO_LANGUAGE, ...LANGUAGE_OPTIONS] : LANGUAGE_OPTIONS
    return languages.map(item => (
      <Text key={item.code} tag={item.code} lineLimit={1}>
        {props.compact ? item.label : sourceLanguageLabel(item.code)}
      </Text>
    ))
  }, [props.source, props.compact])
  return (
    <Picker
      title={props.compact ? title : `默认${title}`}
      labelsHidden={props.compact}
      frame={props.compact ? { maxWidth: 125 } : undefined}
      pickerStyle="menu"
      value={props.value}
      onChanged={props.onChanged}
    >
      {options}
    </Picker>
  )
}
