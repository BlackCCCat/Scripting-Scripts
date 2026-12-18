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
