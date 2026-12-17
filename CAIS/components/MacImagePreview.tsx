import { Image, modifiers, useEffect, useState, type VirtualNode } from "scripting"

const MAX_PREVIEW_WIDTH = 512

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
  const [size, setSize] = useState<{ path: string; width: number; height: number }>()
  useEffect(() => {
    let active = true
    ImageIO.readMetadata(path).then(({ pixelWidth, pixelHeight, orientation }) => {
      if (!active || !pixelWidth || !pixelHeight) return
      const rotated = orientation !== undefined && orientation >= 5 && orientation <= 8
      const [width, height] = rotated ? [pixelHeight, pixelWidth] : [pixelWidth, pixelHeight]
      setSize({ path, width, height })
    }).catch(() => {
      // The native image can still fit within the limits without metadata.
    })
    return () => { active = false }
  }, [path])

  const bounds = size?.path === path ? size : { width: MAX_PREVIEW_WIDTH, height: maxHeight }
  const scale = Math.min(1, MAX_PREVIEW_WIDTH / bounds.width, maxHeight / bounds.height)
  return (
    <Image
      filePath={path}
      resizable
      scaleToFit
      interpolation="high"
      clipShape={{ type: "rect", cornerRadius: 8 }}
      frame={{ maxWidth: bounds.width * scale, maxHeight: bounds.height * scale, alignment: "center" }}
    />
  )
}
