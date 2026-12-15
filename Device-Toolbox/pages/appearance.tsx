import { Rectangle, type ToolbarPlacement } from "scripting";

export const supportsGlass = parseInt(Device.systemVersion, 10) >= 26;
export const actionStyle = supportsGlass ? "glass" : "bordered";
export const primaryActionStyle = supportsGlass ? "glassProminent" : "borderedProminent";
const paper = "systemGroupedBackground";
const bars: ToolbarPlacement[] = ["navigationBar", "bottomBar", "tabBar"];

// Only the background extends behind the bars. Keep scroll insets and keyboard avoidance.
export function pageBackdrop() {
  return (
    <Rectangle fill={paper} ignoresSafeArea={{ regions: "container", edges: "all" }}
      accessibilityHidden allowsHitTesting={false} />
  );
}

export const pageBars = { style: paper, bars } as const;

export function pageSurface() {
  return {
    background: pageBackdrop(),
    scrollContentBackground: "hidden" as const,
    scrollEdgeEffectHidden: supportsGlass ? "vertical" as const : undefined,
    toolbarBackground: pageBars,
  };
}

export function toolbarIcon(label: string, systemImage: string) {
  return { title: "", systemImage, accessibilityLabel: label };
}
