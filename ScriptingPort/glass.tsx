import { Button, Image, ProgressView, Rectangle, Text, VStack, ZStack, type Color, type Shape } from "scripting"

export function hasGlass() {
  return Number.parseInt(Device.systemVersion, 10) >= 26
}

export function glassSurface(shape: Shape) {
  return hasGlass()
    ? { glassEffect: shape, clipShape: shape }
    : { background: { style: "regularMaterial" as const, shape }, clipShape: shape }
}

export function rounded(radius: number): Shape {
  return { type: "rect", cornerRadius: radius, style: "continuous" }
}

export function HUDButton({ title, icon, action, tint, disabled, loading }: {
  title: string
  icon: string
  action: () => void
  tint?: Color
  disabled?: boolean
  loading?: boolean
}) {
  return (
    <Button accessibilityLabel={title} buttonStyle="plain" disabled={disabled || loading} action={action}>
      <ZStack frame={{ width: 44, height: 44 }} contentShape="circle" {...glassSurface("circle")}>
        {loading ? <ProgressView controlSize="small" /> :
          <Image systemName={icon} foregroundStyle={tint || "label"} font="callout" fontWeight="semibold" />}
      </ZStack>
    </Button>
  )
}

export function GlassLoading({ title }: { title: string }) {
  return (
    <ZStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      accessibilityElement="contain" accessibilityAddTraits="isModal">
      <Rectangle fill="rgba(0,0,0,0.18)" ignoresSafeArea={{ regions: "container" }} accessibilityHidden
        onTapGesture={() => {}} />
      <VStack spacing={12} padding={{ horizontal: 24, vertical: 18 }} {...glassSurface(rounded(24))}>
        <ProgressView />
        <Text font="subheadline" fontWeight="semibold" foregroundStyle="label">{title}</Text>
      </VStack>
    </ZStack>
  )
}

