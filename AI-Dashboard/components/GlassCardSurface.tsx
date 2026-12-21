import { RoundedRectangle, ZStack, type CommonViewProps, type DynamicShapeStyle, type VirtualNode } from "scripting"
import { isIOS26OrLater } from "../utils/theme"
import { isNativeMac } from "../utils/platform"

export function glassCardSurface(
  fill: DynamicShapeStyle,
  cornerRadius: number,
  decoration?: VirtualNode,
  animation?: CommonViewProps["animation"],
) {
  const hasGlass = isIOS26OrLater()
  const shape = { type: "rect", cornerRadius, style: "continuous" } as const
  // Mac uses non-interactive clear glass. Other hosts keep the system shape.
  const glassEffect = hasGlass && isNativeMac && typeof UIGlass !== "undefined"
    ? { glass: UIGlass.clear().interactive(false), shape }
    : hasGlass ? shape : undefined
  return {
    background: (
      <ZStack allowsHitTesting={false} accessibilityHidden={true}>
        {!hasGlass ? (
          <RoundedRectangle cornerRadius={cornerRadius} style="continuous" fill="secondarySystemGroupedBackground" />
        ) : null}
        <RoundedRectangle
          cornerRadius={cornerRadius}
          style="continuous"
          fill={fill}
          contentTransition={animation ? "interpolate" : undefined}
          animation={animation}
          opacity={hasGlass ? 0.48 : 1}
        />
        {decoration}
      </ZStack>
    ),
    glassEffect,
  }
}
