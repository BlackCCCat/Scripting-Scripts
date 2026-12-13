// 关于：原理、限制、致谢、责任声明。

import {
  NavigationStack,
  List,
  Section,
  VStack,
  HStack,
  Spacer,
  Text,
  Button,
  Image,
  Script,
  Navigation,
} from "scripting";
import { WORKER_SOURCE_URL } from "../constants";

/** 界面基座：本脚本的 UI 是在这份脚本上改出来的。 */
const UI_BASE_URL = "https://github.com/BlackCCCat/Scripting-Scripts";
const WLOC_URL = "https://github.com/ios151/wloc";
/** 同类的原生实现，协议层可对照着读。 */
const ROAM_CONTROL_URL = "https://github.com/seanhowarthdev/Roam-Control";
const IDEVICE_URL = "https://github.com/jkcoxson/idevice";
const PMD3_URL = "https://github.com/doronz88/pymobiledevice3";

export function AboutPage() {
  const dismiss = Navigation.useDismiss();

  function link(title: string, url: string, systemImage: string) {
    return (
      <Button action={() => void Safari.openURL(url)}>
        <HStack frame={{ maxWidth: "infinity" }} spacing={10}>
          <Image systemName={systemImage} foregroundStyle="systemBlue" frame={{ width: 22 }} />
          <Text foregroundStyle="label">{title}</Text>
          <Spacer />
          <Image systemName="arrow.up.right.square" foregroundStyle="tertiaryLabel" font="caption" />
        </HStack>
      </Button>
    );
  }

  return (
    <NavigationStack>
      <List
        navigationTitle="关于"
        navigationBarTitleDisplayMode="inline"
        toolbar={{ cancellationAction: <Button title="关闭" action={() => dismiss()} /> }}
      >
        {/*
          版本信息。
          反馈 issue 的模板里要填脚本版本和系统版本，摆在最上面省得用户到处找。
          点一下整段复制，贴进 issue 即可。
        */}
        <Section>
          <Button
            action={() => {
              Pasteboard.setString(
                `WLOC ${Script.metadata.version} · ${Device.systemName} ${Device.systemVersion} · ${Device.model}`,
              );
            }}
          >
            <HStack frame={{ maxWidth: "infinity" }} spacing={10}>
              <Image systemName="info.circle" foregroundStyle="systemBlue" frame={{ width: 22 }} />
              <VStack alignment="leading" spacing={2}>
                <Text foregroundStyle="label">WLOC 虚拟定位 {Script.metadata.version}</Text>
                <Text font="caption2" foregroundStyle="secondaryLabel">
                  {Device.systemName} {Device.systemVersion} · {Device.model}
                </Text>
              </VStack>
              <Spacer />
              <Image systemName="doc.on.doc" foregroundStyle="tertiaryLabel" font="caption" />
            </HStack>
          </Button>
        </Section>

        <Section header={<Text>工作原理</Text>}>
          <VStack alignment="leading" spacing={8}>
            <Text font="caption">
              用苹果官方的开发者接口模拟本机定位，与 Xcode 的 Simulate Location 走同一套机制，
              不涉及证书、代理改写或系统文件。
            </Text>
            <Text font="caption2" foregroundStyle="secondaryLabel">
              Loopback 管理设备配对和连接，WLOC 通过它提供的定位服务下发坐标。
            </Text>
          </VStack>
        </Section>

        <Section header={<Text>已知限制</Text>}>
          <VStack alignment="leading" spacing={10}>
            <VStack alignment="leading" spacing={2}>
              <Text font="caption" fontWeight="semibold">金融类应用无法改位置</Text>
              <Text font="caption2" foregroundStyle="secondaryLabel">
                系统会给模拟位置打 isSimulatedBySoftware 标记，银行、保险等据此拒绝；
                加上开发者模式本身即是风控信号。这属于系统机制，本项目不绕过。
              </Text>
            </VStack>
            <VStack alignment="leading" spacing={2}>
              <Text font="caption" fontWeight="semibold">首次使用需要 Loopback</Text>
              <Text font="caption2" foregroundStyle="secondaryLabel">
                在「设置 → 连接」检查是否已安装 Loopback。首次使用请在 Loopback 中完成配对，已有配对可直接复用。
              </Text>
            </VStack>
            <VStack alignment="leading" spacing={2}>
              <Text font="caption" fontWeight="semibold">定位服务不可用</Text>
              <Text font="caption2" foregroundStyle="secondaryLabel">
                请确认设备已开启开发者模式，并在 Loopback 中检查连接和开发者镜像。
                如果系统更新后配对失效，请在 Loopback 中重新配对。
              </Text>
            </VStack>
          </VStack>
        </Section>

        <Section
          header={<Text>致谢与来源</Text>}
          footer={
            <Text font="caption2" foregroundStyle="tertiaryLabel">
              界面沿用 BlackCCCat 的同名 Scripting 脚本；协议层按 wloc for iOS 重写，
              去掉了原先的证书代理那一套。
            </Text>
          }
        >
          {link("BlackCCCat（界面基座）", UI_BASE_URL, "paintbrush.pointed.fill")}
          {link("wloc for iOS", WLOC_URL, "location.fill")}
          {link("Roam Control（原生实现）", ROAM_CONTROL_URL, "swift")}
          {link("idevice（协议参考）", IDEVICE_URL, "chevron.left.forwardslash.chevron.right")}
          {link("pymobiledevice3（协议参考）", PMD3_URL, "chevron.left.forwardslash.chevron.right")}
          {link("全球搜索 Worker", WORKER_SOURCE_URL, "globe")}
        </Section>

        <Section
          header={<Text>责任声明</Text>}
          footer={
            <Text font="caption2" foregroundStyle="tertiaryLabel">
              请只在自己拥有并控制的设备上使用。WLOC 不读取或保存 Loopback 的配对记录。
            </Text>
          }
        >
          <VStack alignment="leading" spacing={8}>
            <Text font="caption">
              位置模拟会影响所有依赖系统定位的应用。使用导航、紧急呼叫、交通出行或位置共享之前，
              请务必先恢复真实位置。
            </Text>
            <Text font="caption" foregroundStyle="systemOrange">
              请勿用于误导他人、伪造证据、获取无权使用的服务，或违反任何第三方服务的规则。
            </Text>
          </VStack>
        </Section>
      </List>
    </NavigationStack>
  );
}
