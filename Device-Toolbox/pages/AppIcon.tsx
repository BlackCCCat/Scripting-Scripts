import { Image, RoundedRectangle } from "scripting";

/** App 图标。还没载入时画个灰方块占位，免得列表的行高一直在跳。 */
export function AppIcon({ icon, size = 30 }: { icon: UIImage | undefined; size?: number }) {
  const shape = { type: "rect", cornerRadius: size * 0.22 } as const;
  return icon ? (
    <Image image={icon} resizable frame={{ width: size, height: size }} clipShape={shape} />
  ) : (
    <RoundedRectangle cornerRadius={size * 0.22} fill="tertiarySystemFill" frame={{ width: size, height: size }} />
  );
}

export function toImages(pngs: Map<string, Uint8Array>): Map<string, UIImage> {
  const map = new Map<string, UIImage>();
  for (const [id, png] of pngs) {
    const data = Data.fromUint8Array(png);
    const image = data ? UIImage.fromData(data) : null;
    if (image) map.set(id, image);
  }
  return map;
}
