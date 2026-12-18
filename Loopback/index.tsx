import { Button, HStack, Navigation, NavigationStack, Script, Text, useEffect, useState } from "scripting";
import { describeError } from "./core/debug";
import { loadPairing } from "./core/pairing";
import { tx } from "./core/i18n";
import { holderText, readHolder, selfName } from "./core/shared";
import { deviceHub } from "./kit/hub";
import { linkHint, watchLink, type LinkKind } from "./kit/network";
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
import { connectionLocked, Working, useSession } from "./pages/TunnelState";
import { PackageSheet } from "./pages/PackageSheet";
import { checkSdk, sdkBusy, sdkSetup } from "./kit/sdkSetup";
import { checkPython, readyCount, snapshot } from "./kit/python";
import { ScriptApiPage, scriptApiTitle, ServicesPage, SpeedPage } from "./pages/TunnelDetails";
import { ConnectionHeader, QuickLink, homeToolbar, LanguagePicker, BackendPicker, type ConnectionAction } from "./pages/HomeControls";
import { isServiceInvocation, PageCoordinator } from "./kit/presentation";
import { detail, Line, Page, PageLink, Panel, success } from "./pages/Glass";

const pages = new PageCoordinator(
  async (pairingOnly) => {
    await Navigation.present({ element: <App pairingOnly={pairingOnly} />, modalPresentationStyle: "fullScreen" });
  },
  () => loadPairing() !== null,
);

function openPage(): void {
  void pages.open().catch((error) => console.error(describeError(error)));
}

export function App({ pairingOnly = false }: { pairingOnly?: boolean } = {}) {
  const dismiss = Navigation.useDismiss();
  const { active, busy, preparing, preflight, sdk, refresh } = useSession();
  const backend = deviceHub.backend;
  const python = backend === "python";
  const bridged = backend !== "native";
  const paired = loadPairing() !== null;
  const missing = missingBackend(backend);
  const [working, setWorking] = useState<ConnectionAction | null>(null);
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
  const installing = backend === "sdk" ? sdkBusy() : python && !!preflight?.packages.some((pkg) => pkg.state === "installing");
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

  async function connect(action: ConnectionAction) {
    if (working || busy || deviceHub.busy) return;
    setWorking(action);
    setVerified(false);
    setError("");
    setStatus(
      action === "disconnect"
        ? tx("正在断开…", "Disconnecting…")
        : python
          ? tx("正在检测并准备 Python 包…", "Checking and preparing Python packages…")
          : tx("连接设备…", "Connecting to device…"),
    );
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
      setError(reported ? "" : failure instanceof Error ? failure.message : describeError(failure));
      setOccupied(holderText(readHolder(), selfName()));
    } finally {
      setWorking(null);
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

  const settings = loadConnectionSettings();
  const pairPage = bridged ? <ProbePairingPage onChanged={pairingChanged} /> : <PairingPage onChanged={pairingChanged} />;
  const settingsPage = <SettingsPage onChanged={resetFeedback} />;
  const unavailable = missing.length > 0;
  const locked = busy || !!working;
  const usable = !!active && !working;
  const canMeasure = usable && active?.backend === "python";
  const notice = error || (!active && (occupied || linkHint(link)));
  const checkDetail =
    python && preflight
      ? !preflight.ok
        ? tx("检测失败", "Failed")
        : `Python ${readyCount(preflight)}/${preflight.packages.length}`
      : undefined;
  return (
    <NavigationStack
      sheet={{
        isPresented: showPackages,
        onChanged: setShowPackages,
        content: <PackageSheet npm={backend === "sdk"} close={() => setShowPackages(false)} retry={retryPackages} />,
      }}
    >
      <Page home title={tx("回环", "Loopback")} barItems={homeToolbar(dismiss)}>
        <ConnectionHeader
          connected={!!active}
          paired={paired}
          disabled={locked || (!active && paired && unavailable)}
          working={working}
          verified={verified}
          engine={backendTitle(backend)}
          link={link}
          pairing={pairPage}
          connect={connect}
        />
        <HStack spacing={12}>
          <QuickLink
            icon="server.rack"
            label={tx("RSD 服务", "RSD Services")}
            disabled={!usable}
            caption={usable ? tx(`${active.services.size} 个服务`, `${active.services.size} services`) : tx("连接后可用", "Connect first")}
            destination={<ServicesPage />}
          />
          <QuickLink
            icon="speedometer"
            label={tx("连接测速", "Speed Tests")}
            disabled={!canMeasure}
            caption={!bridged ? tx("原生 RSD 不支持", "Unavailable on native RSD") : tx("隧道与上传", "Tunnel & upload")}
            destination={<SpeedPage />}
          />
        </HStack>

        {unavailable ? (
          <Panel>
            <Text foregroundStyle="systemRed" font="footnote">
              {bridged
                ? unsupportedMessage(missing)
                : tx(
                    "缺少原生 RSD 接口，请选择「自动」尝试其他方式。",
                    "Native RSD is unavailable. Select Automatic to try another method.",
                  )}
            </Text>
          </Panel>
        ) : null}
        {installing || setupError ? (
          <Panel>
            <Button
              title={
                installing
                  ? tx("查看安装进度", "View Installation Progress")
                  : python
                    ? tx("查看 Python 检测错误", "View Python Error")
                    : tx("查看 npm 安装错误", "View npm Error")
              }
              systemImage="shippingbox"
              action={() => setShowPackages(true)}
            />
          </Panel>
        ) : null}
        <Panel
          footer={
            working && !preparing ? (
              <Working note={status} />
            ) : notice ? (
              <Text foregroundStyle={error ? "systemRed" : detail}>{notice}</Text>
            ) : undefined
          }
        >
          <BackendPicker refresh={resetFeedback} />
          <PageLink
            label={tx("隧道来源", "Tunnel Source")}
            icon="network"
            destination={settingsPage}
            value={settings.source === "proxyApp" ? tx("代理工具", "External VPN") : "Scripting"}
          />
          <Button buttonStyle="plain" disabled={locked || !!active || !paired || unavailable} action={() => connect("verify")}>
            <Line
              icon="bolt.horizontal"
              label={tx("验证一次", "Verify Once")}
              value={
                active
                  ? tx("请先断开", "Disconnect first")
                  : !paired
                    ? tx("请先配对", "Pair first")
                    : verified
                      ? tx("通过", "Passed")
                      : undefined
              }
              valueColor={verified && !active ? success : detail}
            />
          </Button>
        </Panel>

        <Panel>
          <PageLink
            label={tx("配对", "Pair Device")}
            icon="link"
            color={success}
            destination={pairPage}
            value={paired ? tx("已配对", "Paired") : tx("未配对", "Not paired")}
            valueColor={paired ? success : detail}
          />
          <PageLink
            label={tx("兼容性自检", "Compatibility Check")}
            icon="checkmark.shield"
            color={success}
            value={checkDetail}
            destination={<CheckPage />}
          />
          <PageLink label={tx("连接设置", "Connection Settings")} icon="slider.horizontal.3" destination={settingsPage} />
          <PageLink
            label={tx("开发者镜像", "Developer Image")}
            icon="externaldrive"
            color="systemIndigo"
            destination={<DeveloperImagePage />}
          />
        </Panel>
        <Panel>
          <PageLink
            label={scriptApiTitle()}
            icon="chevron.left.forwardslash.chevron.right"
            color={detail}
            destination={<ScriptApiPage />}
          />
          <LanguagePicker refresh={refresh} />
        </Panel>
      </Page>
    </NavigationStack>
  );
}

async function run() {
  const lifecycle = monitorTunnel(pages);
  Script.onResume((event) => {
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
