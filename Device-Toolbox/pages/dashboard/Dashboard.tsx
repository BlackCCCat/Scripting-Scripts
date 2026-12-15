import { pageBackdrop, pageSurface } from "../appearance";
import { tr } from "../../core/i18n";
import { refreshLanguage } from "../../core/language";
import { useLanguage } from "../useLanguage";
import {
  GeometryReader, HStack, Image, NamespaceReader, NavigationStack, ProgressView, ScrollView, Spacer, Text, Toggle, VStack, ZStack,
} from "scripting";
import { LINK_LABEL } from "../../kit/network";
import { InfoPage } from "../InfoPage";
import { PowerMenu } from "../PowerMenu";
import { SettingsPage } from "../SettingsPage";
import { DeviceArt, deviceName } from "./DeviceArt";
import { Meters } from "./Meters";
import { QuickTools } from "./Tools";
import { ZoomLink } from "./ZoomLink";
import { useOverview, type Overview } from "./overview";

function DeviceCard({ model, namespace }: { model: Overview; namespace: NamespaceID }) {
  useLanguage();
  const { connected, pending, progress, link, active, error, changeConnection } = model;
  const busy = pending !== null;
  const status = busy ? (pending ? tr("连接中…") : tr("断开中…")) : connected ? tr("已连接") : tr("未连接");
  const system = `${Device.systemName} ${Device.systemVersion}`;
  return (
    <VStack alignment="leading" spacing={8}>
      <VStack spacing={0} clipShape={{ type: "rect", cornerRadius: 28 }}>
        <ZoomLink id="device" namespace={namespace} destination={<InfoPage />} plain>
          <ZStack alignment="leading" frame={{ height: 151 }} clipped>
            <ZStack
              saturation={connected ? 1 : 0.36}
              animation={{ value: connected, animation: Animation.easeOut(0.55) }}
              accessibilityHidden
            >
              <DeviceArt active={active} pending={busy} connected={connected} />
            </ZStack>
            <GeometryReader>
              {({ size }) => (
                <VStack
                  alignment="leading" spacing={6} foregroundStyle="white"
                  frame={{ width: size.width * 0.5, height: size.height - 44, alignment: "leading" }}
                  padding={{ leading: 20, top: 22 }}
                >
                  <HStack spacing={6}>
                    <Text font={24} fontWeight="bold" lineLimit={1} minScaleFactor={0.58}>{deviceName()}</Text>
                    <Image systemName="chevron.right" font="caption" fontWeight="bold" opacity={0.8} />
                  </HStack>
                  <Text font="subheadline" lineLimit={1} minScaleFactor={0.7} opacity={0.92}>
                    {link === "unknown" ? system : `${system}  ·  ${LINK_LABEL[link]}`}
                  </Text>
                  <Spacer minLength={5} />
                  <HStack spacing={6} padding={{ horizontal: 12, vertical: 6 }}
                    background={{ style: "rgba(4,20,59,0.40)", shape: "capsule" }}>
                    <Image systemName="circle.fill" font={8} foregroundStyle={busy ? "#FFDC80" : connected ? "#65FFBE" : "white"} />
                    <Text font="footnote" fontWeight="semibold" lineLimit={1} minScaleFactor={0.8}>{status}</Text>
                  </HStack>
                </VStack>
              )}
            </GeometryReader>
          </ZStack>
        </ZoomLink>
        <Toggle
          toggleStyle="switch" value={pending ?? connected} disabled={busy}
          onChanged={enabled => void changeConnection(enabled)}
          padding={{ horizontal: 19 }} frame={{ minHeight: 58 }}
          background="secondarySystemGroupedBackground"
          sensoryFeedback={{ trigger: connected, feedback: "selection" }}
        >
          <HStack spacing={9}>
            {busy ? <ProgressView /> : <Image systemName="link" foregroundStyle="systemBlue" fontWeight="semibold" />}
            <Text font={busy ? "subheadline" : "headline"} lineLimit={2}>
              {busy ? progress || status : "Loopback"}
            </Text>
          </HStack>
        </Toggle>
      </VStack>
      {error ? <Text font="footnote" foregroundStyle="systemRed" padding={{ horizontal: 8 }}>{error}</Text> : null}
    </VStack>
  );
}

export function Dashboard() {
  const { locale } = useLanguage();
  const model = useOverview();
  return (
    <NavigationStack background={pageBackdrop()}>
      <NamespaceReader>
        {namespace => (
          <ScrollView {...pageSurface()}
            navigationTitle={tr("设备工具箱")}
            navigationBarTitleDisplayMode="large"
            toolbar={{
              topBarTrailing: [
                <PowerMenu key={locale} enabled={model.connected && model.pending === null} />,
                <ZoomLink id="settings" namespace={namespace} destination={<SettingsPage />} label={tr("连接设置")}>
                  <Image systemName="gearshape" />
                </ZoomLink>,
              ],
            }}
            onAppear={() => { refreshLanguage(); model.setVisible(true); }}
            onDisappear={() => model.setVisible(false)}
            refreshable={model.refresh}
          >
            <VStack spacing={15} frame={{ maxWidth: 620 }} padding={{ horizontal: 18, top: 4, bottom: 24 }}>
              <DeviceCard model={model} namespace={namespace} />
              <Meters model={model} namespace={namespace} />
              <QuickTools namespace={namespace} health={model.summary?.health} />
            </VStack>
          </ScrollView>
        )}
      </NamespaceReader>
    </NavigationStack>
  );
}
