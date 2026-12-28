import { NativeView, UIViewRepresentable, type VirtualNode } from "scripting";
import type { UIColor, UIFont, UILabel, UIView } from "UIKit";

type Kit = typeof import("UIKit");
export type PopupLabel = { node: VirtualNode; dispose: () => void };

// Never import the runtime module at startup on hosts without native JSX.
export function keyboardRenderer(enabled: boolean) {
  if (!enabled || typeof UIViewRepresentable !== "function") return null;
  try {
    const kit = require("UIKit") as Kit;
    if (kit.UIView && kit.UILabel && kit.UIColor && kit.UIFont) {
      return new KeyboardRenderer(kit);
    }
  } catch {}
  return null;
}

class KeyboardRenderer {
  private colors = new Map<string, UIColor>();
  private fonts = new Map<number, UIFont>();
  private mounted = false;

  constructor(private kit: Kit) {}

  private color(value: string) {
    const cached = this.colors.get(value);
    if (cached) return cached;
    const { UIColor } = this.kit;
    let color: UIColor;
    try {
      if (value === "label") color = UIColor.labelColor;
      else if (value === "tertiaryLabel") color = UIColor.tertiaryLabelColor;
      else if (value === "white") color = UIColor.whiteColor;
      else if (/^#[\da-f]{6}$/i.test(value)) {
        const rgb = parseInt(value.slice(1), 16);
        color = UIColor.colorWithRed_green_blue_alpha(
          (rgb >> 16) / 255, ((rgb >> 8) & 255) / 255, (rgb & 255) / 255, 1,
        );
      } else return null;
    } catch {
      return null;
    }
    this.colors.set(value, color);
    return color;
  }

  private font(size: number) {
    let font = this.fonts.get(size);
    if (!font) {
      font = this.kit.UIFont.systemFontOfSize(size);
      this.fonts.set(size, font);
    }
    return font;
  }

  // Keep the touch owner outside UIKit. Only the clipped tint changes immediately;
  // the key's shape, glass, scaling and rectangular hit frame still belong to JSX.
  pressTint(
    foreground: string, width: number, height: number,
    shape: { type: "rect"; cornerRadius: number },
  ) {
    const color = this.color(foreground);
    if (!color) return null;
    const { UIView } = this.kit;
    let view: UIView | null = null;
    let pressed = false;
    let visited = false;
    let attached = false;
    const makeOverlay = () => ({
      alignment: "center" as const,
      content: (
        <UIViewRepresentable
          makeUIView={() => {
            const tint = new UIView();
            tint.userInteractionEnabled = false;
            return tint;
          }}
          updateUIView={(tint: UIView) => {
            if (view === tint) return;
            view = tint;
            attached = false;
            tint.backgroundColor = color;
            tint.alpha = pressed ? 0.16 : 0;
          }}
          dismantleUIView={(tint: UIView) => { if (view === tint) view = null; }}
          frame={{ width, height }}
          clipShape={shape}
          allowsHitTesting={false}
          accessibilityHidden
        />
      ),
    });
    let overlay: ReturnType<typeof makeOverlay> | undefined;
    const ready = () => attached && view != null;
    return {
      // First press stays on the existing feedback path; mount at release.
      overlayFor: (active: boolean) => {
        if (!visited || (active && !ready())) return undefined;
        return overlay ??= makeOverlay();
      },
      setPressed: (active: boolean) => {
        if (active) visited = true;
        pressed = active;
        if (!view) return;
        try {
          // Only promote text surfaces after a real keyboard view is attached.
          if (!attached && active && view.window != null) {
            attached = true;
            this.mounted = true;
          }
          view.alpha = active ? 0.16 : 0;
        } catch {
          view = null;
        }
      },
      ready,
    };
  }

  private label(color: UIColor, size: number, scale: number) {
    const label = new this.kit.UILabel();
    label.userInteractionEnabled = false;
    label.textColor = color;
    label.font = this.font(size);
    label.adjustsFontSizeToFitWidth = true;
    label.minimumScaleFactor = scale;
    return label;
  }

  // Called outside render, once per visited key. A mount belongs to one key
  // only, so overlapping fingers never share a label.
  popup(
    title: string, foreground: string, size: number, width: number, height: number,
  ): PopupLabel | null {
    if (!this.mounted || typeof NativeView !== "function" || !this.kit.createViewMount) {
      return null;
    }
    try {
      const color = this.color(foreground);
      if (!color) return null;
      const label = this.label(color, size, 0.52);
      label.textAlignment = 1;
      label.text = title;
      const mount = this.kit.createViewMount(label);
      return {
        node: <NativeView mount={mount} frame={{ width, height }} allowsHitTesting={false} accessibilityHidden />,
        dispose: () => mount.dispose(),
      };
    } catch {
      return null;
    }
  }

  candidate(
    text: string, foreground: string, size: number,
    width: number, height: number, scale: number,
  ): VirtualNode | null {
    if (!this.mounted || width <= 0 || height < size) return null;
    const color = this.color(foreground);
    if (!color) return null;
    return (
      <UIViewRepresentable
        key={`${foreground}:${size}:${scale}`}
        makeUIView={() => {
          const label = this.label(color, size, scale);
          label.allowsDefaultTighteningForTruncation = true;
          return label;
        }}
        updateUIView={(label: UILabel) => { label.text = text; }}
        frame={{ width, height }}
        allowsHitTesting={false}
      />
    );
  }
}
