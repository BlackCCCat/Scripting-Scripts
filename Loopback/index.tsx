import {
  Button,
  HStack,
  Image,
  List,
  Navigation,
  NavigationLink,
  NavigationStack,
  Script,
  Section,
  Text,
  VStack,
  useEffect,
  useState,
  type Color,
} from "scripting";
import { describeError } from "./core/debug";
import { loadPairing } from "./core/pairing";
import { tx } from "./core/i18n";
import { holderText, readHolder, selfName } from "./core/shared";
import { deviceHub } from "./kit/hub";
import { LINK_LABEL, linkHint, needsAttention, watchLink, type LinkKind } from "./kit/network";
import { loadConnectionSettings } from "./kit/settings";
import { CheckPage } from "./pages/CheckPage";
import { DeveloperImagePage } from "./pages/DeveloperImagePage";
import { PairingPage } from "./pages/PairingPage";
import { SettingsPage } from "./pages/SettingsPage";
import { monitorTunnel } from "./kit/lifecycle";
import { serveLoopback } from "./kit/service";
import { backendTitle, missingBackend } from "./kit/backend";
import { unsupportedMessage } from "./kit/apiSupport";
import { PairingPage as ProbePairingPage } from "./pages/probe/PairingPage";
import { connectionLocked, Row, Working, useSession } from "./pages/TunnelState";
import { PackageSheet } from "./pages/PackageSheet";
import { checkSdk, sdkBusy, sdkSetup } from "./kit/sdkSetup";
import { checkPython, readyCount, snapshot } from "./kit/python";
import { ScriptCommands, ServiceDirectory, SpeedTest, UploadSpeedTest } from "./pages/TunnelDetails";
import { homeToolbar, LanguageSection, BackendPicker } from "./pages/HomeControls";
import { isServiceInvocation, PageCoordinator } from "./kit/presentation";

const pages = new PageCoordinator(
  async pairingOnly => {
    await Navigation.present({ element: <App pairingOnly={pairingOnly} />, modalPresentationStyle: "fullScreen" });
  },
  () => loadPairing() !== null,
);

function openPage(): void {
  void pages.open().catch(error => console.error(describeError(error)));
}

function ActionRow({ title, subtitle, systemImage, color }: { title: string; subtitle: string; systemImage: string; color: Color }) {
  return (
    <HStack spacing={12}>
      <Image systemName={systemImage} foregroundStyle={color} font="title3" frame={{ width: 30 }} />
      <VStack alignment="leading" spacing={2}>
        <Text>{title}</Text>
        <Text font="caption" foregroundStyle="secondaryLabel">
          {subtitle}
        </Text>
      </VStack>
    </HStack>
  );
}

export function App({ pairingOnly = false }: { pairingOnly?: boolean } = {}) {
  const dismiss = Navigation.useDismiss();
  const { active, busy, preparing, preflight, sdk, refresh } = useSession();
  const backend = deviceHub.backend;
  const python = backend === "python";
  const bridged = backend !== "native";
  const paired = loadPairing() !== null;
  const missing = missingBackend(backend);
  const [working, setWorking] = useState(false);
  const [verified, setVerified] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [occupied, setOccupied] = useState("");
  const [link, setLink] = useState<LinkKind>("unknown");

  useEffect(() => watchLink(setLink), []);
  useEffect(() => {
    setOccupied(holderText(readHolder(), selfName()));
  }, []);

  useEffect(() => {
    if (pairingOnly || missing.length || busy || active || connectionLocked()) return;
    if (python && !preflight) void checkPython().catch(() => undefined);
    if (backend === "sdk" && sdk.stage === "idle") void checkSdk().catch(() => undefined);
  }, [pairingOnly, backend, missing.length, busy, active, preflight, sdk.stage]);

  const [showPackages, setShowPackages] = useState(false);
  const installing = backend === "sdk" ? sdkBusy() : python && !!preflight?.packages.some(pkg => pkg.state === "installing");
  const setupError = backend === "sdk" ? sdk.error : python ? preflight?.error : undefined;
  useEffect(() => {
    if (pairingOnly || (!installing && !setupError && !(python && preparing))) setShowPackages(false);
    else if (installing || setupError) setShowPackages(true);
  }, [pairingOnly, python, preparing, installing, setupError]);

  function retryPackages() {
    if (connectionLocked()) return;
    setError("");
    void (backend === "sdk" ? checkSdk() : checkPython()).catch(() => undefined);
  }

  function resetFeedback() {
    setVerified(false);
    setError("");
    refresh();
  }

  async function connect(action: "keep" | "verify" | "disconnect") {
    if (working || busy || deviceHub.busy) return;
    setWorking(true);
    setVerified(false);
    setError("");
    setStatus(action === "disconnect" ? tx("正在断开…", "Disconnecting…")
      : python ? tx("正在检测并准备 Python 包…", "Checking and preparing Python packages…")
      : tx("连接设备…", "Connecting to device…"));
    try {
      if (action === "disconnect") {
        await deviceHub.disconnect();
      } else if (action === "verify") {
        await deviceHub.verify(setStatus);
        setVerified(true);
      } else {
        await deviceHub.get(setStatus);
      }
      setOccupied("");
    } catch (failure) {
      // The installation sheet already shows package errors and a retry action.
      const reported = deviceHub.backend === "sdk" ? sdkSetup().error : deviceHub.backend === "python" && snapshot().preflight?.error;
      setError(reported ? ""
        : failure instanceof Error ? failure.message : describeError(failure));
      setOccupied(holderText(readHolder(), selfName()));
    } finally {
      setWorking(false);
    }
  }

  function pairingChanged() {
    resetFeedback();
    pages.notifyPairingChanged();
  }

  if (pairingOnly) {
    return (
      <NavigationStack>
        <PairingPage onChanged={pairingChanged} onClose={() => dismiss()} />
      </NavigationStack>
    );
  }

  const packages = preflight?.packages ?? [];
  const ready = readyCount(preflight);
  const checkDetail = backend === "wasm" ? tx("检查 WebAssembly 与 node:tls", "Check WebAssembly and node:tls")
    : backend === "sdk" ? tx("检查 rsd-sdk 和 Scripting 适配器", "Check rsd-sdk and the Scripting adapter")
    : !python ? tx("检查设备和原生 RSD 接口", "Check the device and native RSD APIs")
    : preparing ? tx("正在准备 Python 环境…", "Preparing Python…")
    : !preflight ? tx("检查设备、Python 包与 OpenSSL", "Check the device, Python packages and OpenSSL")
    : !preflight.ok ? tx("Python 检测失败，查看详情", "Python checks failed · View details")
    : tx(`Python 包已就绪 ${ready}/${packages.length}`, `Python packages ready: ${ready}/${packages.length}`);
  const settings = loadConnectionSettings();
  const notice = occupied || (paired ? "" : tx("还没有配对。先跑一次兼容性自检，再去配对。", "Not paired. Run the compatibility check, then pair a device.")) || linkHint(link);

  const feedback = active ? tx("切换 RSD 连接方式或修改连接设置前，请先断开。", "Disconnect before changing the RSD method or connection settings.")
    : verified ? tx("✓ 验证通过，测试连接已断开。", "✓ Connection verified. The test connection is closed.")
    : notice || tx("验证一次会在测试完成后断开。", "Verify Once closes the test connection when finished.");

  return (
    <NavigationStack
      sheet={{
        isPresented: showPackages,
        onChanged: setShowPackages,
        content: <PackageSheet npm={backend === "sdk"} close={() => setShowPackages(false)} retry={retryPackages} />,
      }}
    >
      <List
        navigationTitle={tx("回环", "Loopback")}
        listStyle="insetGroup"
        toolbar={homeToolbar(dismiss)}
      >
        {!missing.length ? null : (
          <Section>
            <HStack spacing={10} alignment="top">
              <Image systemName="exclamationmark.octagon.fill" foregroundStyle="systemRed" font="title3" frame={{ width: 26 }} />
              <VStack alignment="leading" spacing={4}>
                <Text fontWeight="semibold">{tx("当前版本不支持所选连接方式", "The selected RSD method is unavailable")}</Text>
                <Text font="caption" foregroundStyle="secondaryLabel">
                  {bridged ? unsupportedMessage(missing)
                    : tx("缺少原生 RSD 接口，请选择「自动」尝试其他方式。", "Native RSD is unavailable. Select Automatic to try another method.")}
                </Text>
              </VStack>
            </HStack>
          </Section>
        )}

        <Section
          header={<Text>{tx("状态", "Status")}</Text>}
          footer={working ? undefined : (
            <Text foregroundStyle={error ? "systemRed" : notice && !verified && !active ? "systemOrange" : "secondaryLabel"}>
              {error || feedback}
            </Text>
          )}
        >
          <Row label={tx("配对记录", "Pairing")} value={paired ? tx("已配对", "Paired") : tx("未配对", "Not paired")}
            color={paired ? "systemGreen" : "systemOrange"} />
          <Row label={tx("隧道来源", "Tunnel Source")} value={settings.source === "proxyApp" ? tx("代理工具提供", "External VPN") : tx("Scripting 自身", "Scripting")} />
          <BackendPicker refresh={resetFeedback} />
          <Row label={tx("隧道", "Tunnel")} value={backendTitle(backend) + " · " + (active ? tx("已连接", "Connected") : tx("未连接", "Disconnected"))}
            color={active ? "systemGreen" : "secondaryLabel"} />
          {link === "unknown" ? null : <Row label={tx("网络", "Network")} value={LINK_LABEL[link]}
            color={needsAttention(link) ? "systemOrange" : "secondaryLabel"} />}
          {working ? (preparing ? null : <Working note={status} />) : active ? (
            <Button title={tx("断开", "Disconnect")} systemImage="xmark.circle" disabled={busy} action={() => connect("disconnect")} />
          ) : paired ? (
            <Button title={tx("连接并保持", "Connect and Keep Open")} systemImage="link" disabled={busy || !!missing.length} action={() => connect("keep")} />
          ) : null}
          {!working && !active && paired ? (
            <Button title={tx("验证一次", "Verify Once")} systemImage="bolt.horizontal.circle" disabled={busy || !!missing.length} action={() => connect("verify")} />
          ) : null}
          {installing || setupError ? (
            <Button title={installing ? tx("查看安装进度", "View Installation Progress") : python ? tx("查看 Python 检测错误", "View Python Error") : tx("查看 npm 安装错误", "View npm Error")}
              systemImage={installing ? "arrow.down.circle" : "exclamationmark.circle"} action={() => setShowPackages(true)} />
          ) : null}
        </Section>

        <Section header={<Text>{tx("操作", "Actions")}</Text>}>
          <NavigationLink destination={<CheckPage />}>
            <ActionRow title={tx("兼容性自检", "Compatibility Check")} subtitle={checkDetail} systemImage="checklist" color="systemBlue" />
          </NavigationLink>
          <NavigationLink destination={bridged ? <ProbePairingPage onChanged={pairingChanged} /> : <PairingPage onChanged={pairingChanged} />}>
            <ActionRow title={tx("配对", "Pair Device")} subtitle={tx("配一次，其他脚本通过服务接入", "Pair once; other scripts use the service")} systemImage="link" color="systemGreen" />
          </NavigationLink>
          <NavigationLink destination={<SettingsPage onChanged={resetFeedback} />}>
            <ActionRow title={tx("连接设置", "Connection Settings")} subtitle={tx("隧道来源、地址和日志", "Tunnel source, address and logs")} systemImage="slider.horizontal.3" color="systemIndigo" />
          </NavigationLink>
          <NavigationLink destination={<DeveloperImagePage />}>
            <ActionRow title={tx("开发者镜像", "Developer Image")} subtitle={bridged ? tx("缓存、下载与镜像源", "Cache, download and image source") : tx("下载、缓存与挂载", "Download, cache and install")} systemImage="arrow.down.circle" color="systemTeal" />
          </NavigationLink>
        </Section>

        {active && !working ? <ServiceDirectory active={active} /> : null}
        {!working && active?.backend === "python" ? <SpeedTest /> : null}
        {!working && active?.backend === "python" ? <UploadSpeedTest /> : null}
        <ScriptCommands />
        <LanguageSection refresh={refresh} />
      </List>
    </NavigationStack>
  );
}

async function run() {
  const lifecycle = monitorTunnel(pages);
  Script.onResume(event => {
    // Each resume has its own source; the initial snapshot never changes.
    if (!isServiceInvocation(event.invocation?.source ?? "other")) {
      lifecycle.resume();
      void deviceHub.refresh();
      if (Script.env !== "home_screen") openPage();
    }
  });

  ScriptSession.serve((message, request) => lifecycle.serve(message, () => serveLoopback(message, request, pages)));

  // Only ensureTunnel may request pairing UI on a service cold start.
  // Manual/Script.run launches open UI. Dismissal never exits this service.
  if (Script.env !== "home_screen" && !isServiceInvocation(Script.invocation?.source ?? "other")) openPage();
}

void run();
