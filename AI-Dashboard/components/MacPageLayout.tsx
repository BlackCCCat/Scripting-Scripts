import { Text, VStack } from "scripting"

// Mac Scripting windows measure ScrollView content from its intrinsic width.
// A stable, expandable canvas keeps fields and buttons aligned instead of
// letting a narrow child push the remaining controls beyond the window edge.
export const MAC_PAGE_FRAME = {
  minWidth: 560,
  maxWidth: "infinity",
  idealWidth: 860,
  alignment: "leading",
} as const

export function MacPageContent(props: { children: any }) {
  return (
    <VStack
      alignment="leading"
      spacing={14}
      padding={{ horizontal: 24, vertical: 18 }}
      frame={MAC_PAGE_FRAME}
    >
      {props.children}
    </VStack>
  )
}

export function MacCard(props: {
  title?: string
  children: any
  footer?: string
}) {
  return (
    <VStack
      alignment="leading"
      spacing={10}
      padding={16}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      background={{
        style: "secondarySystemGroupedBackground",
        shape: { type: "rect", cornerRadius: 16, style: "continuous" },
      }}
    >
      {props.title ? <Text font="headline">{props.title}</Text> : null}
      {props.children}
      {props.footer ? (
        <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={4}>
          {props.footer}
        </Text>
      ) : null}
    </VStack>
  )
}
