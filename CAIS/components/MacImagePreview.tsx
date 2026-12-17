import { Image, modifiers, type VirtualNode } from "scripting"

export function macCardDecoration(
  shape: { type: "rect"; cornerRadius: number },
  glass: boolean,
  hasImage: boolean,
  overlay?: VirtualNode,
) {
  if (!glass || !hasImage) return { glassEffect: glass ? shape : undefined, overlay }

  // Clip the glass shadow to the card, not the selection or hover outline.
  const surface = modifiers().glassEffect(shape).clipShape(shape)
  if (overlay) surface.overlay(overlay)
  return { modifiers: surface }
}

export function MacImagePreview({ path, maxHeight }: { path: string; maxHeight: number }) {
  return (
    <Image
      filePath={path}
      resizable
      scaleToFit
      interpolation="high"
      clipShape={{ type: "rect", cornerRadius: 8 }}
      frame={{ maxWidth: 512, idealHeight: maxHeight, maxHeight, alignment: "center" }}
    />
  )
}
