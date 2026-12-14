// 兼容性自检。进页面跑一遍，也能手动再跑。
//
// 不连接设备。Python 模式额外检查 OpenSSL 和所需依赖。

import {
  Button,
  HStack,
  Image,
  List,
  ProgressView,
  Script,
  Section,
  Spacer,
  Text,
  VStack,
  useEffect,
  useState,
  type Color,
} from "scripting";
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
import { connectionLocked, useSession } from "./TunnelState";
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

/** 链路也算一条：蜂窝下配对基本成不了，属于「能用但得先弄一下」。 */
function checkLink(link: LinkKind): Check {
  if (link === "unknown") return { label: tx("网络", "Network"), state: "unknown", detail: tx("读不到当前链路", "The current link is unavailable") };
  if (!needsAttention(link)) return { label: tx("网络", "Network"), state: "ok", detail: LINK_LABEL[link] };
  return { label: tx("网络", "Network"), state: "warn", detail: linkHint(link) };
}

/** 隧道被别的脚本占着也算一条：不是坏了，是现在轮不到。 */
function checkHolder(): Check {
  const occupied = holderText(readHolder(), selfName());
  return occupied
    ? { label: tx("设备隧道", "Device tunnel"), state: "warn", detail: occupied }
    : { label: tx("设备隧道", "Device tunnel"), state: "ok", detail: tx("没有别的脚本占着", "No other script is holding it") };
}

export function CheckPage() {
  const { busy: sessionBusy, active, note, preparing, preflight, sdk } = useSession();
  const backend = deviceHub.backend;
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
      const permissions: ("fileSystem" | "localDevVPN" | "pythonExecution")[] = ["fileSystem"];
      if (python && !missingBackend("python").length) permissions.push("pythonExecution");
      if ((backend === "native" && vpnSupport().supported) || loadConnectionSettings().source === "builtIn") permissions.push("localDevVPN");
      let granted: string[] = [];
      try {
        granted = await Script.requestAccess(permissions);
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
      } else if (python && !connectionLocked() &&
          (recheck || !snapshot().preflight) && granted.includes("pythonExecution")) {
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
        checkAccess(granted, permissions),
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

  // 进页面就跑一遍：这一页的全部意义就是「告诉我行不行」，不该还要再点一下
  useEffect(() => {
    void run();
  }, []);

  // A retry from the sheet can finish after the other checks.
  const checks: Check[] | null = baseChecks && [
    baseChecks[0],
    python ? {
      label: "Python · CDTunnel",
      state: missingBackend("python").length ? "fail" : !preflight ? "unknown" : preflight.ok ? "ok" : "fail",
      detail: missingBackend("python").length ? tx("缺少 Python.runFile", "Python.runFile unavailable")
        : !preflight ? tx("等待检测", "Awaiting checks")
        : preflight.ok ? tx("Python 包和 OpenSSL 已就绪", "Python packages and OpenSSL are ready")
        : tx("运行环境检测失败，详见下方", "Runtime checks failed. See details below."),
    } : backend === "sdk" ? {
      label: backendTitle(backend),
      state: missing.length || sdk.error ? "fail" : sdk.stage === "ready" ? "ok" : "unknown",
      detail: missing.length ? unsupportedMessage(missing) : sdk.error || (sdk.stage !== "ready"
        ? tx("正在准备 rsd-sdk…", "Preparing rsd-sdk…")
        : tx("rsd-sdk 已加载，Scripting 适配器已就绪。请用「验证一次」测试完整握手。",
          "rsd-sdk and its Scripting adapter are ready. Use Verify Once to test the handshake.")),
    } : backend === "native" ? checkTunnelApi(vpnSupport(), Device.appVersion) : {
      label: backendTitle(backend),
      state: missing.length || wasmError ? "fail" : "ok",
      detail: missing.length ? unsupportedMessage(missing)
        : wasmError || tx("内置 smoltcp 模块已加载，已找到 node:tls。请用「验证一次」测试完整握手。",
          "Embedded smoltcp loaded and node:tls detected. Use Verify Once to test the handshake."),
    },
    ...baseChecks.slice(1),
  ];
  const state = checks ? verdict(checks) : "unknown";

  return (
    <List
      navigationTitle={tx("兼容性自检", "Compatibility Check")}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      toolbar={{
        topBarTrailing: <Button title={tx("重新检查", "Check Again")} systemImage="arrow.clockwise" disabled={busy || ((python || backend === "sdk") && (sessionBusy || !!active))} action={() => void run(true)} />,
      }}
    >
      <Section
        footer={
          <Text foregroundStyle="tertiaryLabel">
            {python ? active ? tx("显示建立当前隧道时的检测结果。", "Showing the checks from this connection.")
              : tx("优先复用本机已有的依赖。缺少所需版本时，自动通过 Shell 运行 pip install。", "Reuses local packages and runs pip install through Shell for missing versions.")
              : backend === "sdk" ? tx("缺少 rsd-sdk 时会自动运行 npm install，安装后验证加载。", "Missing rsd-sdk packages are installed with npm and checked before use.")
              : tx("仅检查本机能力。开发者模式需要连接设备才能确认。", "Local checks only. Confirming Developer Mode requires a device connection.")}
          </Text>
        }
      >
        {busy ? (
          <HStack spacing={10}>
            <ProgressView />
            <Text foregroundStyle="secondaryLabel">{python && sessionBusy && note ? note : tx("检查中…", "Checking…")}</Text>
          </HStack>
        ) : (
          <HStack spacing={10}>
            <Image systemName={STATE_SYMBOL[state]} foregroundStyle={STATE_COLOR[state]} font="title2" />
            <Text fontWeight="medium">{VERDICT_TEXT[state]}</Text>
            <Spacer />
          </HStack>
        )}
      </Section>

      {checks ? (
        <Section header={<Text>{tx("逐项", "Details")}</Text>}>
          {checks.map((check) => (
            <HStack key={check.label} spacing={10} alignment="top">
              {/* 图标列定宽，不然每行文字起点都不一样 */}
              <Image
                systemName={STATE_SYMBOL[check.state]}
                foregroundStyle={STATE_COLOR[check.state]}
                frame={{ width: 24 }}
              />
              <VStack alignment="leading" spacing={2}>
                <Text foregroundStyle="label">{check.label}</Text>
                <Text font="caption" foregroundStyle="secondaryLabel">
                  {check.detail}
                </Text>
              </VStack>
              <Spacer />
            </HStack>
          ))}
        </Section>
      ) : null}
      {python && preflight && !preparing ? <PythonPackages report={preflight} preparing={false} details /> : null}
    </List>
  );
}
