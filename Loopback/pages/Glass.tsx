import {
  Button,
  Canvas,
  Divider,
  HStack,
  Image,
  NavigationLink,
  Rectangle,
  ScrollView,
  Spacer,
  Text,
  VStack,
  ZStack,
  gradient,
  useColorScheme,
  type Color,
  type CommonViewProps,
  type DynamicShapeStyle,
  type ToolBarProps,
  type VirtualNode,
  type VStackProps,
} from "scripting";

import { drawGlassArcs } from "./arcs";

type Content = VStackProps["children"];
const supportsGlassButtons = Number.parseInt(Device.systemVersion, 10) >= 26;
export const glass = supportsGlassButtons && typeof UIGlass !== "undefined";
export const secondaryButton = supportsGlassButtons ? "glass" : "bordered";
export const primaryButton = supportsGlassButtons ? "glassProminent" : "borderedProminent";
export const detail: DynamicShapeStyle = { light: "#405773", dark: "#C1D5EF" };
export const accent: DynamicShapeStyle = { light: "#075ECC", dark: "#80CAFF" };
export const success: DynamicShapeStyle = { light: "#006950", dark: "#58E6B7" };

// All geometry belongs to the background. Scrolling content retains the system and keyboard insets.
export function Backdrop({ home = false }: { home?: boolean } = {}) {
  const dark = useColorScheme() === "dark";
  return (
    <ZStack ignoresSafeArea={{ regions: "container" }} allowsHitTesting={false} accessibilityHidden>
      <Rectangle
        fill={{
          light: gradient("linear", {
            stops: [
              { color: "#F4FBFF", location: 0 },
              { color: "#C8E7FF", location: 0.46 },
              { color: "#CFD4FF", location: 0.86 },
              { color: "#B8EBFF", location: 1 },
            ],
            startPoint: "topLeading",
            endPoint: "bottomTrailing",
          }),
          dark: gradient("linear", {
            stops: [
              { color: "#0A1932", location: 0 },
              { color: "#0C274B", location: 0.36 },
              { color: "#121D46", location: 0.72 },
              { color: "#092743", location: 1 },
            ],
            startPoint: "topLeading",
            endPoint: "bottomTrailing",
          }),
        }}
      />
      {typeof Canvas !== "undefined" ? (
        <Canvas opaque={false} draw={(ctx, size) => drawGlassArcs(ctx, size, dark, home)} />
      ) : null}
    </ZStack>
  );
}

export function surface(interactive = false): CommonViewProps {
  const shape = { type: "rect", cornerRadius: glass ? 24 : 16 } as const;
  return glass
    ? { glassEffect: { glass: UIGlass.regular().interactive(interactive), shape } }
    : { background: { style: "regularMaterial", shape } };
}

// The inset list clips the section corners and draws its own row separators.
export function listRowBackground() {
  return glass ? <Rectangle fill="clear" glassEffect="rect" /> : <Rectangle fill="regularMaterial" />;
}

// "toolbar" is itself a Scripting modifier. Apply it once, on the native view.
export function Page({
  title,
  children,
  barItems,
  home = false,
}: {
  title: string;
  children: Content;
  barItems?: ToolBarProps;
  home?: boolean;
}) {
  return (
    <ScrollView
      navigationTitle={title}
      navigationBarTitleDisplayMode="inline"
      toolbar={barItems}
      scrollDismissesKeyboard="interactively"
      background={<Backdrop home={home} />}
    >
      <VStack
        spacing={15}
        alignment="leading"
        padding={{ horizontal: 18, top: 8, bottom: 26 }}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
      >
        {children}
      </VStack>
    </ScrollView>
  );
}

// Controls only change spacing and dividers. The panel itself stays noninteractive.
export function Panel({
  header,
  footer,
  children,
  controls = false,
}: {
  header?: VirtualNode;
  footer?: VirtualNode;
  children: Content;
  controls?: boolean;
}) {
  const rows = [children].flat(2).filter((item): item is VirtualNode => item != null && typeof item === "object");
  if (!rows.length) return null;
  return (
    <VStack spacing={7} alignment="leading">
      {header ? (
        <HStack padding={{ horizontal: 13 }} font="subheadline" fontWeight="semibold" foregroundStyle={detail}>
          {header}
        </HStack>
      ) : null}
      <VStack
        spacing={controls ? 4 : 0}
        alignment="leading"
        padding={{ horizontal: controls ? 12 : 16, vertical: controls ? 9 : 2 }}
        frame={{ maxWidth: "infinity", alignment: "leading" }}
        {...surface()}
      >
        {rows.map((item, index) => (
          <VStack key={item.key ?? index} spacing={0} alignment="leading">
            {index && !controls ? <Divider /> : null}
            <VStack
              spacing={0}
              alignment="leading"
              padding={{ vertical: 2 }}
              frame={{ minHeight: 46, maxWidth: "infinity", alignment: "leading" }}
            >
              {item}
            </VStack>
          </VStack>
        ))}
      </VStack>
      {footer ? (
        <HStack padding={{ horizontal: 13 }} font="footnote" foregroundStyle={detail}>
          {footer}
        </HStack>
      ) : null}
    </VStack>
  );
}

type LineProps = { icon: string; label: string; color?: Color | DynamicShapeStyle; value?: string; valueColor?: Color | DynamicShapeStyle };
export function Line({
  icon,
  label,
  color = accent,
  value,
  valueColor = detail,
  arrow,
  children,
}: LineProps & {
  arrow?: boolean;
  children?: VirtualNode;
}) {
  return (
    <HStack spacing={10} frame={{ maxWidth: "infinity", minHeight: 44, alignment: "leading" }} contentShape="rect">
      <Image systemName={icon} foregroundStyle={color} frame={{ width: 24 }} font="title3" accessibilityHidden />
      <Text foregroundStyle="label">{label}</Text>
      <Spacer minLength={2} />
      {value ? (
        <Text font="subheadline" foregroundStyle={valueColor} multilineTextAlignment="trailing">
          {value}
        </Text>
      ) : null}
      {children}
      {arrow ? (
        <Image systemName="chevron.right" font="caption" fontWeight="semibold" foregroundStyle="secondaryLabel" accessibilityHidden />
      ) : null}
    </HStack>
  );
}

export function PageLink({ destination, asButton, ...line }: LineProps & { destination: VirtualNode; asButton?: boolean }) {
  return (
    <NavigationLink destination={destination} buttonStyle={asButton ? secondaryButton : "plain"}>
      <Line {...line} arrow />
    </NavigationLink>
  );
}

export function Action({
  icon,
  label,
  action,
  disabled,
  destructive = false,
}: {
  icon: string;
  label: string;
  action: () => void;
  disabled?: boolean;
  destructive?: boolean;
}) {
  return (
    <Button buttonStyle={secondaryButton} role={destructive ? "destructive" : undefined} disabled={disabled} action={action}>
      <HStack
        spacing={10}
        foregroundStyle={destructive ? "systemRed" : accent}
        frame={{ maxWidth: "infinity", minHeight: 44, alignment: "leading" }}
        contentShape="rect"
      >
        <Image systemName={icon} frame={{ width: 24 }} accessibilityHidden />
        <Text>{label}</Text>
      </HStack>
    </Button>
  );
}
