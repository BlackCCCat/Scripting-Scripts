import { actionStyle, pageSurface, primaryActionStyle, toolbarIcon } from "../../pages/appearance";
import { tr } from "../../core/i18n"
import {
  Button,
  Circle,
  HStack,
  Image,
  Picker,
  ProgressView,
  RoundedRectangle,
  ScrollView,
  Spacer,
  Text,
  TextField,
  VStack,
  Toolbar,
  ToolbarItem,
  type Color,
  type ModalPresentation,
  type VirtualNode,
} from "scripting"

type ViewChildren =
  | boolean
  | VirtualNode
  | (boolean | VirtualNode | (boolean | VirtualNode | null | undefined)[] | null | undefined)[]
  | null
  | undefined

export const INK = "label"
export const ACCENT = "systemBlue"
export const MUTED = "secondaryLabel"
const PAPER = "systemGroupedBackground"
const SURFACE = "secondarySystemGroupedBackground"
const LINE = "separator"
const COLORS = {
  blue: ACCENT, teal: "systemTeal", indigo: "systemIndigo", coral: "systemPink",
  green: "systemGreen", orange: "systemOrange", red: "systemRed", neutral: MUTED,
} as const

export type AccentTone = keyof typeof COLORS

export function toneColor(tone: AccentTone): Color {
  return COLORS[tone]
}

const SOFT = "tertiarySystemFill"

function surface(style: Color, cornerRadius: number) {
  return { style, shape: { type: "rect" as const, cornerRadius, style: "continuous" as const } }
}

function feedback(kind: "lightImpact" | "notificationSuccess" | "notificationError") {
  try {
    HapticFeedback[kind]()
  } catch (error) {
    console.warn(`[ui] 触觉反馈不可用：${String(error)}`)
  }
}

export function hapticTap() { feedback("lightImpact") }
export function hapticSuccess() { feedback("notificationSuccess") }
export function hapticError() { feedback("notificationError") }

type BarRole = "cancel" | "destructive" | "close" | "confirm"

function tapped(action: () => void) {
  return () => {
    hapticTap()
    action()
  }
}

export function barButton(label: string, systemImage: string, action: () => void, role?: BarRole) {
  return (
    <Button
      {...toolbarIcon(label, systemImage)}
      {...(role ? { role } : {})}
      action={tapped(action)}
    />
  )
}

// The host treats toolbar, sheet and refreshable as view modifiers even on
// custom components. Only the native ScrollView should receive those props.
interface PageCanvasProps {
  toolbar?: never
  sheet?: never
  refreshable?: never
  navigationTitle?: never
  navigationBarTitleDisplayMode?: never
  children: ViewChildren
  pageTitle: string
  trailingAction?: VirtualNode
  dismissAction?: VirtualNode
  detailSheet?: ModalPresentation
  onRefresh?: () => Promise<void>
}

export function PageCanvas({
  children, pageTitle, trailingAction, dismissAction, detailSheet, onRefresh,
}: PageCanvasProps) {
  return (
    <ScrollView {...pageSurface()}
      axes="vertical"
      frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      navigationTitle={pageTitle}
      navigationBarTitleDisplayMode="inline"
      toolbar={trailingAction || dismissAction ? (
        <Toolbar>
          {dismissAction ? <ToolbarItem placement="cancellationAction">{dismissAction}</ToolbarItem> : null}
          {trailingAction ? <ToolbarItem placement="topBarTrailing">{trailingAction}</ToolbarItem> : null}
        </Toolbar>
      ) : { topBarTrailing: [] }}
      sheet={detailSheet}
      refreshable={onRefresh}
      tint={ACCENT}
    >
      <VStack
        alignment="leading"
        spacing={12}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        padding={{ horizontal: 18, top: 12, bottom: 36 }}
      >
        {children}
      </VStack>
    </ScrollView>
  )
}

interface SunkenSlotProps {
  children: ViewChildren
  contentPadding?: number
  spacing?: number
  cornerRadius?: number
}

interface BentoCardProps extends SunkenSlotProps {
  tone?: AccentTone
}

export function BentoCard({ children, tone, contentPadding = 16, spacing = 12, cornerRadius = 20 }: BentoCardProps) {
  const hasTone = Boolean(tone && tone !== "neutral")
  const softBackground = tone === "red" || tone === "orange" || tone === "green" || tone === "coral"
  const fill = softBackground ? SOFT : SURFACE
  return (
    <VStack
      alignment="leading"
      spacing={0}
      frame={{ maxWidth: "infinity" }}
      background={surface(fill, cornerRadius)}
      {...(hasTone && tone ? {
        overlay: (
          <RoundedRectangle
            cornerRadius={cornerRadius}
            style="continuous"
            stroke={{ shapeStyle: toneColor(tone), strokeStyle: { lineWidth: 0.9 } }}
            opacity={0.28}
            allowsHitTesting={false}
          />
        ),
      } : {})}
      tint={tone ? toneColor(tone) : ACCENT}
    >
      <VStack
        alignment="leading" spacing={spacing} padding={contentPadding}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
      >
        {children}
      </VStack>
    </VStack>
  )
}

export function SunkenSlot({ children, contentPadding = 12, spacing = 8, cornerRadius = 12 }: SunkenSlotProps) {
  return (
    <VStack
      alignment="leading"
      spacing={0}
      frame={{ maxWidth: "infinity" }}
      background={surface(PAPER, cornerRadius)}
      contentShape="rect"
    >
      <VStack
        alignment="leading" spacing={spacing} padding={contentPadding}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
      >
        {children}
      </VStack>
    </VStack>
  )
}

interface InputFieldSlotProps {
  label: string
  value: string
  onChanged: (next: string) => void
  placeholder?: string
  systemImage?: string
  monospaced?: boolean
  keyboardType?: "default" | "numbersAndPunctuation" | "numberPad" | "URL" | "asciiCapable"
}

export function InputFieldSlot({
  label, value, onChanged, placeholder, systemImage, monospaced = false, keyboardType = "default",
}: InputFieldSlotProps) {
  return (
    <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <HStack spacing={6}>
        {systemImage ? <Image systemName={systemImage} font={12} foregroundStyle={MUTED} /> : null}
        <Text font="footnote" fontWeight="medium" foregroundStyle={MUTED}>{label}</Text>
      </HStack>
      <HStack
        spacing={6}
        frame={{ maxWidth: "infinity", minHeight: 44 }}
        padding={{ horizontal: 12 }}
        background={surface(PAPER, 12)}
      >
        <TextField
          title={label}
          prompt={placeholder ?? label}
          value={value}
          onChanged={onChanged}
          monospaced={monospaced}
          keyboardType={keyboardType}
          autocorrectionDisabled
          textInputAutocapitalization="never"
          font="subheadline"
          foregroundStyle={INK}
        />
      </HStack>
    </VStack>
  )
}

interface SymbolProps {
  systemName: string
  tone: AccentTone
  size: number
  iconSize: number
}

export function IconBadge({ systemName, tone, size, iconSize }: SymbolProps) {
  return (
    <Image
      systemName={systemName}
      font={iconSize}
      fontWeight="medium"
      foregroundStyle={toneColor(tone)}
      frame={{ width: size, height: size }}
      background={surface(SOFT, Math.round(size * 0.33))}
    />
  )
}

interface StatusPillProps {
  text: string
  tone: AccentTone
  showDot?: boolean
}

export function StatusPill({ text, tone, showDot = false }: StatusPillProps) {
  return (
    <HStack spacing={6}>
      {showDot ? <Circle fill={toneColor(tone)} frame={{ width: 7, height: 7 }} /> : null}
      <Text font="caption" fontWeight="semibold" foregroundStyle={toneColor(tone)} lineLimit={1}>
        {text}
      </Text>
    </HStack>
  )
}

interface SectionHeaderProps {
  title: string
  trailing?: string
  tone?: AccentTone
}

export function SectionHeader({ title, trailing, tone = "neutral" }: SectionHeaderProps) {
  return (
    <HStack spacing={8} frame={{ maxWidth: "infinity" }} padding={{ horizontal: 3, top: 6 }}>
      <Text font="headline" fontWeight="semibold" foregroundStyle={INK} lineLimit={2}>{title}</Text>
      <Spacer />
      {trailing ? (
        <Text
          font="caption" foregroundStyle={toneColor(tone)} lineLimit={1}
          truncationMode="middle" multilineTextAlignment="trailing" minScaleFactor={0.85}
        >
          {trailing}
        </Text>
      ) : null}
    </HStack>
  )
}

interface ActionProps {
  title: string
  systemImage?: string
  tone?: AccentTone
  isDisabled?: boolean
  isBusy?: boolean
  action: () => void
}

function ActionButton({
  title, systemImage, tone, isDisabled, isBusy, action, kind,
}: ActionProps & { kind: "primary" | "secondary" | "compact" }) {
  const isPrimary = kind === "primary"
  const compact = kind === "compact"
  const blocked = Boolean(isDisabled || isBusy)
  const color = toneColor(tone ?? "blue")
  return (
    <Button
      buttonStyle={isPrimary ? primaryActionStyle : actionStyle}
      controlSize={compact ? "regular" : "large"}
      tint={color}
      disabled={blocked}
      accessibilityLabel={title}
      action={() => {
        if (blocked) return
        hapticTap()
        action()
      }}
    >
      <HStack
        spacing={compact ? 5 : 8}
        frame={compact ? { minHeight: 28 } : { minHeight: 24, minWidth: 0, maxWidth: "infinity" }}
      >
        {isBusy ? <ProgressView controlSize="small" /> : systemImage ? (
          <Image systemName={systemImage} font={compact ? 13 : 16} fontWeight="medium" />
        ) : null}
        <Text
          font={compact ? "footnote" : "subheadline"} fontWeight="semibold"
          lineLimit={compact ? 1 : 2} minScaleFactor={0.85} multilineTextAlignment="center"
        >
          {title}
        </Text>
      </HStack>
    </Button>
  )
}

export function PrimaryButton(props: ActionProps) {
  return <ActionButton {...props} kind="primary" />
}

export function SecondaryButton(props: ActionProps) {
  return <ActionButton {...props} kind="secondary" />
}

export function CompactButton(props: ActionProps) {
  return <ActionButton {...props} kind="compact" />
}

interface SegmentedOption<T extends string | number> {
  label: string
  value: T
}

interface SegmentedProps<T extends string | number> {
  forceSegments?: boolean
  options: readonly SegmentedOption<T>[]
  value: T
  onChanged: (next: T) => void
  tone?: AccentTone
  isDisabled?: boolean
}

export function SegmentedPills<T extends string | number>({
  options, value, onChanged, tone = "blue", isDisabled = false, forceSegments = false,
}: SegmentedProps<T>) {
  return (
    <Picker title={tr("选项")} labelsHidden
      pickerStyle={forceSegments || options.length <= 3 ? "segmented" : "menu"}
      value={options.findIndex(item => item.value === value)}
      onChanged={(index: number) => { if (options[index]) onChanged(options[index].value) }}
      disabled={isDisabled}
      tint={toneColor(tone)}
    >
      {options.map((item, index) => <Text key={String(item.value)} tag={index}>{item.label}</Text>)}
    </Picker>
  )
}

interface MetricProps {
  label: string
  value: string
  subtitle?: string
  tone: AccentTone
  systemName: string
  monospaced?: boolean
}

export function MetricTile({ label, value, subtitle, tone, systemName, monospaced = false }: MetricProps) {
  return (
    <BentoCard contentPadding={14} spacing={7} cornerRadius={17}>
      <HStack spacing={6}>
        <Image systemName={systemName} font={13} foregroundStyle={toneColor(tone)} />
        <Text font="footnote" foregroundStyle={MUTED} lineLimit={1} minScaleFactor={0.86}>{label}</Text>
      </HStack>
      <Text
        font="title2" fontWeight="semibold" monospacedDigit monospaced={monospaced}
        foregroundStyle={tone === "red" || tone === "orange" ? toneColor(tone) : INK}
        lineLimit={1} minScaleFactor={0.62}
      >
        {value}
      </Text>
      {subtitle ? <Text font="caption" foregroundStyle={MUTED} lineLimit={2}>{subtitle}</Text> : null}
    </BentoCard>
  )
}

interface GaugeProps {
  percent: number | null
  tone?: AccentTone
  height?: number
}

export function GaugeBar({ percent, tone = "blue", height = 6 }: GaugeProps) {
  const value = percent !== null && Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : null
  if (value === null) {
    return <HStack frame={{ maxWidth: "infinity", minHeight: height, maxHeight: height }} background={LINE} clipShape="capsule" />
  }
  return (
    <ProgressView
      value={value} total={100} progressViewStyle="linear" tint={toneColor(tone)}
      frame={{ maxWidth: "infinity", minHeight: height }}
    />
  )
}

interface RowProps {
  label: string
  value: string
  monospaced?: boolean
  showDivider?: boolean
}

export function KeyValueRow({
  label, value, monospaced = false, showDivider = false,
}: RowProps) {
  const stacked = value.includes("\n") || value.length > 25
    || label.length + value.length > (monospaced ? 24 : 31)
  const name = <Text font={stacked ? "footnote" : "subheadline"} foregroundStyle={MUTED}>{label}</Text>
  const content = (
    <Text
      font="subheadline" fontWeight="medium" monospaced={monospaced}
      foregroundStyle={INK}
      fixedSize={{ horizontal: false, vertical: true }}
      multilineTextAlignment={stacked ? "leading" : "trailing"} textSelection
    >
      {value}
    </Text>
  )
  return (
    <VStack alignment="leading" spacing={9} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      {stacked ? (
        <VStack alignment="leading" spacing={5}>{name}{content}</VStack>
      ) : (
        <HStack alignment="firstTextBaseline" spacing={8} frame={{ maxWidth: "infinity" }}>
          {name}<Spacer />{content}
        </HStack>
      )}
      {showDivider ? <DividerLine /> : null}
    </VStack>
  )
}

export function DividerLine() {
  return <HStack frame={{ maxWidth: "infinity", minHeight: 0.6, maxHeight: 0.6 }} background={LINE} />
}
