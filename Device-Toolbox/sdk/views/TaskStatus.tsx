import { tr } from "../../core/i18n";
import { HStack, Image, ProgressView, Text } from "scripting"
import { ACCENT, INK, MUTED, BentoCard, CompactButton, toneColor } from "./design"

interface TaskStatusProps {
  isLoading: boolean
  loadingText: string
  error: string | null
  onRetry: () => void
}

export function TaskStatusSection({
  isLoading, loadingText, error, onRetry,
}: TaskStatusProps) {
  if (isLoading) {
    return (
      <HStack spacing={12} frame={{ maxWidth: "infinity", minHeight: 52, alignment: "leading" }} padding={{ horizontal: 6 }}>
        <ProgressView tint={ACCENT} controlSize="small" />
        <Text font="subheadline" foregroundStyle={MUTED}>{loadingText}</Text>
      </HStack>
    )
  }
  if (!error) return null
  return (
    <BentoCard spacing={10}>
      <HStack spacing={10}>
        <Image systemName="exclamationmark.triangle" foregroundStyle={toneColor("red")} font={18} />
        <Text font="headline" foregroundStyle={INK} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {tr("操作未完成")}</Text>
        <CompactButton title={tr("重试")} systemImage="arrow.clockwise" action={onRetry} />
      </HStack>
      <Text font="footnote" foregroundStyle={MUTED} textSelection>{error}</Text>
    </BentoCard>
  )
}
