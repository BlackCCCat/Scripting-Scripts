// 兼容性自检。进页面跑一遍，也能手动再跑。
//
// 不连接设备。Python 模式额外检查 OpenSSL 和所需依赖。

import { Button, HStack, Image, Script, Spacer, Text, VStack, useEffect, useState, type Color, type ScriptingApi } from "scripting";
import { Panel, Page } from "./Glass";
import { debugLog, describeError } from "../core/debug";
import { holderText, readHolder, selfName } from "../core/shared";
import {
  VERDICT_TEXT,
  checkAccess,
  checkBonjour,
  checkDeveloperMode,
  checkSharedDomain,
  checkSystem,
  checkTunnelApi,
  verdict,
  type Check,
  type CheckState,
} from "../kit/capability";
import { LINK_LABEL, classifyLink, linkHint, needsAttention, type LinkKind } from "../kit/network";
import { deviceHub } from "../kit/hub";
import { checkSdk } from "../kit/sdkSetup";
import { checkPython, serial, snapshot } from "../kit/python";
import { connectionLocked, useSession, Working } from "./TunnelState";
import { PythonPackages } from "./PythonPackages";
import { loadStack } from "../kit/wasm/transport";
import { backendTitle, missingBackend } from "../kit/backend";
import { loadConnectionSettings } from "../kit/settings";
import { unsupportedMessage, vpnSupport } from "../kit/apiSupport";
import { tx } from "../core/i18n";

const STATE_SYMBOL: Record<CheckState, string> = {
  ok: "checkmark.circle.fill",
  warn: "exclamationmark.triangle.fill",
  fail: "xmark.octagon.fill",
  unknown: "questionmark.circle.fill",
};

const STATE_COLOR: Record<CheckState, Color> = {
  ok: "systemGreen",
  warn: "systemOrange",
  fail: "systemRed",
  unknown: "secondaryLabel",
};

function checkLink(link: LinkKind): Check {
  if (link === "unknown")
    return { label: tx("网络", "Network"), state: "unknown", detail: tx("无法识别网络类型", "The current link is unavailable") };
  if (!needsAttention(link)) return { label: tx("网络", "Network"), state: "ok", detail: LINK_LABEL[link] };
  return { label: tx("网络", "Network"), state: "warn", detail: linkHint(link) };
}

function checkHolder(): Check {
  const occupied = holderText(readHolder(), selfName());
  return occupied
    ? { label: tx("设备隧道", "Device tunnel"), state: "warn", detail: occupied }
    : { label: tx("设备隧道", "Device tunnel"), state: "ok", detail: tx("未被其他脚本占用", "Available") };
}

export function CheckPage() {
  const { busy: sessionBusy, active, note, preparing, preflight, sdk } = useSession();
  const backend = deviceHub.backend;
  const engineTitle = backendTitle(backend);
  const python = backend === "python";
  const missing = missingBackend(backend);
  const [wasmError, setWasmError] = useState("");
  const [baseChecks, setChecks] = useState<Check[] | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(recheck = false) {
    if (busy) return;
    setBusy(true);
    try {
      /*
        权限要先问：`requestAccess` 在「按脚本授权」开着时会弹窗，
        而弹窗必须由用户的动作引出来，不能等到后面再补。
        按当前连接方式和回环来源请求权限。
      */
      const reasons: Partial<Record<ScriptingApi, string>> = {
        fileSystem: tx("检查配对脚本和开发者镜像所需的文件访问权限。", "Check file access for pairing scripts and developer images."),
      };
      if (python && !missing.length) {
        reasons.pythonExecution = tx("检查 Python 隧道所需的 OpenSSL 和依赖包。", "Check OpenSSL and the packages needed for the Python tunnel.");
      }
      if ((backend === "native" && vpnSupport().supported) || loadConnectionSettings().source === "builtIn") {
        reasons.localDevVPN = tx("检查原生隧道或内置回环所需的本机开发 VPN 权限。", "Check local developer VPN access for the native tunnel or built-in loopback.");
      }
      let granted: string[] = [];
      try {
        granted = await Script.requestAccess(reasons);
      } catch (error) {
        debugLog("check", "requestAccess 失败", describeError(error));
      }

      if (backend === "wasm" && !missing.length) {
        try {
          loadStack();
          setWasmError("");
        } catch (error) {
          setWasmError(tx("加载内置 smoltcp 模块失败。", "Cannot load the embedded smoltcp module. ") + describeError(error));
        }
      }
      if (backend === "sdk" && !missing.length && !active && (recheck || sdk.stage !== "failed")) {
        await checkSdk().catch(() => undefined);
      }
      if (python && snapshot().preparing) {
        await checkPython().catch(() => undefined);
      } else if (python && !connectionLocked() && (recheck || !snapshot().preflight) && granted.includes("pythonExecution")) {
        // 检测失败时仍展示逐个包的结果和具体原因。
        await serial(checkPython).catch(() => undefined);
      }
      let link: LinkKind = "unknown";
      try {
        link = classifyLink(await Device.getNetworkState());
      } catch (error) {
        debugLog("check", "读不到链路", describeError(error));
      }

      setChecks([
        checkSystem(Device.systemVersion, Device.systemName),
        checkAccess(granted, Object.keys(reasons)),
        checkBonjour(typeof Bonjour !== "undefined"),
        checkSharedDomain(),
        checkLink(link),
        checkHolder(),
        checkDeveloperMode(),
      ]);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void run();
  }, []);

  // A retry from the sheet can finish after the other checks.
  const checks: Check[] | null = baseChecks && [
    baseChecks[0],
    python
      ? {
          label: engineTitle,
          state: missing.length ? "fail" : !preflight ? "unknown" : preflight.ok ? "ok" : "fail",
          detail: missing.length
            ? tx("缺少 Python.runFile", "Python.runFile unavailable")
            : !preflight
              ? tx("等待检测", "Awaiting checks")
              : preflight.ok
                ? tx("Python 包和 OpenSSL 已就绪", "Python packages and OpenSSL are ready")
                : tx("运行环境检测失败，详见下方", "Runtime checks failed. See details below."),
        }
      : backend === "sdk"
        ? {
            label: engineTitle,
            state: missing.length || sdk.error ? "fail" : sdk.stage === "ready" ? "ok" : "unknown",
            detail: missing.length
              ? unsupportedMessage(missing)
              : sdk.error ||
                (sdk.stage !== "ready"
                  ? tx("正在准备 rsd-sdk…", "Preparing rsd-sdk…")
                  : tx(
                      "rsd-sdk 已加载，Scripting 适配器已就绪。请用「验证一次」测试完整握手。",
                      "rsd-sdk and its Scripting adapter are ready. Use Verify Once to test the handshake.",
                    )),
          }
        : backend === "native"
          ? checkTunnelApi(vpnSupport(), Device.appVersion)
          : {
              label: engineTitle,
              state: missing.length || wasmError ? "fail" : "ok",
              detail: missing.length
                ? unsupportedMessage(missing)
                : wasmError ||
                  tx(
                    "内置 smoltcp 模块已加载，已找到 node:tls。请用「验证一次」测试完整握手。",
                    "Embedded smoltcp loaded and node:tls detected. Use Verify Once to test the handshake.",
                  ),
            },
    ...baseChecks.slice(1),
  ];
  const state = checks ? verdict(checks) : "unknown";
  const pending = checks?.filter((item) => item.state === "unknown");
  const summary =
    state === "unknown" && pending?.length === 1 && pending[0].id === "developerMode"
      ? tx("开发者模式待确认", "Developer Mode Unverified")
      : VERDICT_TEXT[state];

  return (
    <Page
      title={tx("兼容性自检", "Compatibility Check")}
      barItems={{
        topBarTrailing: (
          <Button
            title={tx("重新检查", "Check Again")}
            systemImage="arrow.clockwise"
            labelStyle="iconOnly"
            disabled={busy || ((python || backend === "sdk") && (sessionBusy || !!active))}
            action={() => void run(true)}
          />
        ),
      }}
    >
      <Panel
        footer={
          <Text>
            {python
              ? active
                ? tx("显示建立当前隧道时的检测结果。", "Showing the checks from this connection.")
                : tx(
                    "优先复用本机已有的依赖。缺少所需版本时，自动通过 Shell 运行 pip install。",
                    "Reuses local packages and runs pip install through Shell for missing versions.",
                  )
              : backend === "sdk"
                ? tx(
                    "缺少 rsd-sdk 时会自动运行 npm install，安装后验证加载。",
                    "Missing rsd-sdk packages are installed with npm and checked before use.",
                  )
                : tx(
                    "仅检查本机能力。开发者模式需要连接设备才能确认。",
                    "Local checks only. Confirming Developer Mode requires a device connection.",
                  )}
          </Text>
        }
      >
        {busy ? (
          <Working note={python && sessionBusy && note ? note : tx("检查中…", "Checking…")} />
        ) : (
          <HStack spacing={10}>
            <Image systemName={STATE_SYMBOL[state]} foregroundStyle={STATE_COLOR[state]} font="title2" />
            <VStack spacing={3} alignment="leading">
              <Text font="headline">{summary}</Text>
              <Text font="subheadline" foregroundStyle="secondaryLabel">
                {engineTitle}
              </Text>
            </VStack>
            <Spacer />
          </HStack>
        )}
      </Panel>

      {checks ? (
        <Panel header={<Text>{tx("本机环境", "Local Environment")}</Text>}>
          {checks.map((check) => (
            <HStack key={check.label} spacing={10} padding={{ vertical: 6 }}>
              <VStack alignment="leading" spacing={2}>
                <Text foregroundStyle="label">{check.label}</Text>
                <Text font="caption" foregroundStyle="secondaryLabel">
                  {check.detail}
                </Text>
              </VStack>
              <Spacer />
              <Image systemName={STATE_SYMBOL[check.state]} foregroundStyle={STATE_COLOR[check.state]} frame={{ width: 24 }} />
            </HStack>
          ))}
        </Panel>
      ) : null}
      {python && preflight && !preparing ? <PythonPackages report={preflight} preparing={false} details /> : null}
    </Page>
  );
}
