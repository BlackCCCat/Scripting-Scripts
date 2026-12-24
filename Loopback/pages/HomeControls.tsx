import { Button, Circle, HStack, Image, NavigationLink, Picker, Script, Spacer, Text, VStack, type VirtualNode } from "scripting";
import { language, setLanguage, tx } from "../core/i18n";
import { backendTitle, mode, setMode } from "../kit/backend";
import { formatInterfaceKind, type LockdownStageOutcome, type LockdownVerifyResult } from "../kit/direct/session";
import { LINK_LABEL, needsAttention, type LinkKind } from "../kit/network";
import { accent, Action, detail, glass, Line, Panel, success, surface } from "./Glass";
import { connectionLocked } from "./TunnelState";

export function homeToolbar(dismiss: () => void) {
  async function minimize() {
    if (Script.supportsMinimization() && (await Script.minimize().catch(() => false))) return;
    dismiss();
  }
  return {
    topBarLeading:
      Script.env === "home_screen"
        ? undefined
        : [
            <Button title={tx("关闭", "Close")} systemImage="xmark" labelStyle="iconOnly" action={() => Script.exit()} />,
            <Button title={tx("最小化", "Minimize")} systemImage="minus" labelStyle="iconOnly" action={minimize} />,
          ],
  };
}

type RefreshProps = { refresh: () => void };

export function BackendPicker({ refresh }: RefreshProps) {
  const title = tx("RSD 连接方式", "RSD Method");
  const locked = connectionLocked();
  return (
    <Line icon="square.stack.3d.up" label={title}>
      <HStack spacing={4}>
        {locked ? <Image systemName="lock.fill" font="caption2" foregroundStyle="secondaryLabel" /> : null}
        <Picker
          title={title}
          pickerStyle="menu"
          labelsHidden
          value={mode()}
          disabled={locked}
          onChanged={(value: string) => {
            if (connectionLocked()) return;
            setMode(value);
            refresh();
          }}
        >
          <Text tag="auto">{tx("自动", "Automatic")}</Text>
          <Text tag="wasm">{backendTitle("wasm")}</Text>
          <Text tag="python">{backendTitle("python")}</Text>
          <Text tag="sdk">{backendTitle("sdk")}</Text>
          <Text tag="native">{backendTitle("native")}</Text>
        </Picker>
      </HStack>
    </Line>
  );
}

export function LanguagePicker({ refresh }: RefreshProps) {
  const title = tx("界面语言", "Language");
  return (
    <Line icon="globe" label={title} color={detail}>
      <Picker
        title={title}
        pickerStyle="menu"
        labelsHidden
        value={language()}
        onChanged={(value: string) => {
          setLanguage(value === "zh" || value === "en" ? value : "system");
          refresh();
        }}
      >
        <Text tag="system">{tx("跟随系统", "System Default")}</Text>
        <Text tag="zh">中文</Text>
        <Text tag="en">English</Text>
      </Picker>
    </Line>
  );
}

export type ConnectionAction = "keep" | "verify" | "disconnect";

type StatusProps = {
  direct?: boolean;
  connected: boolean;
  paired: boolean;
  disabled: boolean;
  working: ConnectionAction | null;
  verified: boolean;
  engine: string;
  link: LinkKind;
  pairing: VirtualNode;
  connect: (action: ConnectionAction) => void;
};

export function ConnectionHeader({
  direct = false,
  connected,
  paired,
  disabled,
  working,
  verified,
  engine,
  link,
  pairing,
  connect,
}: StatusProps) {
  const pair = !connected && !paired;
  const disconnect = working ? working === "disconnect" : connected;
  const state =
    working === "disconnect"
      ? tx("正在断开", "Disconnecting")
      : working === "verify"
        ? tx("正在验证", "Verifying")
        : working
          ? tx("正在连接", "Connecting")
          : connected
            ? tx("已连接", "Connected")
            : pair
              ? tx("尚未配对", "Not Paired")
              : verified
                ? tx("验证通过", "Verified")
                : tx("未连接", "Disconnected");
  const caption =
    connected || working
      ? engine
      : pair
        ? direct
          ? tx("先导入 Lockdownd 记录", "Import a Lockdownd record first")
          : tx("先配对这台设备", "Pair this device first")
        : verified
          ? direct
            ? tx("独立会话已关闭", "Direct session closed")
            : tx("测试连接已断开", "Test connection closed")
          : direct
            ? engine
            : tx("配对记录已就绪", "Pairing ready");
  const action = pair
    ? direct
      ? tx("导入记录", "Import Record")
      : tx("本机配对", "Pair Device")
    : disconnect
      ? tx("断开连接", "Disconnect")
      : tx("连接并保持", "Connect");
  // Keep the interactive surface itself fixed, including when the label changes.
  const control = (
    <Text
      opacity={disabled ? 0.6 : 1}
      font="callout"
      fontWeight="semibold"
      lineLimit={1}
      minScaleFactor={0.72}
      foregroundStyle={disconnect ? "systemRed" : "white"}
      frame={{ width: 122, height: 46 }}
      contentShape="capsule"
      {...(glass
        ? {
            glassEffect: {
              glass: disconnect ? UIGlass.regular().interactive() : UIGlass.regular().tint("systemBlue").interactive(),
              shape: "capsule" as const,
            },
          }
        : {
            background: { style: disconnect ? ("regularMaterial" as const) : ("systemBlue" as const), shape: "capsule" as const },
          })}
    >
      {action}
    </Text>
  );
  return (
    <HStack spacing={10} padding={{ horizontal: 5 }} frame={{ minHeight: 116 }}>
      <VStack spacing={7} alignment="leading" frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <HStack spacing={9}>
          <Circle
            frame={{ width: 11, height: 11 }}
            accessibilityHidden
            fill={working || pair ? "systemBlue" : connected || verified ? "systemGreen" : "secondaryLabel"}
          />
          <Text font="largeTitle" fontWeight="bold" lineLimit={1} minScaleFactor={0.55}>
            {state}
          </Text>
        </HStack>
        <HStack spacing={4} font="footnote" foregroundStyle={detail}>
          <Text lineLimit={1} minScaleFactor={0.72}>
            {caption}
          </Text>
          {link !== "unknown" ? (
            <HStack spacing={4}>
              <Text>·</Text>
              {link === "wifi" ? <Image systemName="wifi" accessibilityHidden /> : null}
              <Text foregroundStyle={needsAttention(link) ? "systemOrange" : detail} lineLimit={1}>
                {LINK_LABEL[link]}
              </Text>
            </HStack>
          ) : null}
        </HStack>
      </VStack>
      {pair ? (
        <NavigationLink destination={pairing} buttonStyle="plain" disabled={disabled}>
          {control}
        </NavigationLink>
      ) : (
        <Button action={() => connect(disconnect ? "disconnect" : "keep")} buttonStyle="plain" disabled={disabled}>
          {control}
        </Button>
      )}
    </HStack>
  );
}

function stageValue(stage: LockdownStageOutcome) {
  if (stage.status === "passed") return { text: tx("通过", "Passed"), color: success };
  if (stage.status === "failed") return { text: tx("失败", "Failed"), color: "systemRed" as const };
  if (stage.status === "skipped") return { text: tx("跳过", "Skipped"), color: detail };
  return { text: tx("进行中…", "Pending…"), color: accent };
}

function stageIcon(stage: LockdownStageOutcome) {
  if (stage.status === "passed") return "checkmark.circle.fill";
  if (stage.status === "failed") return "xmark.circle.fill";
  if (stage.status === "skipped") return "minus.circle";
  return "hourglass";
}

export function LockdownVerifyPanel({
  result,
  running,
  onCancel,
}: {
  result: LockdownVerifyResult;
  running: boolean;
  onCancel: () => void;
}) {
  const rows: [string, LockdownStageOutcome][] = [
    [tx("文件离线校验", "Offline Check"), result.stages.offline],
    [tx("设备信任确认", "Device Trust"), result.stages.trust],
    [tx("授权只读操作", "Read-Only Query"), result.stages.readOnly],
    [tx("会话关闭", "Session Close"), result.stages.close],
  ];
  const unauthNote =
    result.unauthorizedBlocked === true
      ? tx("未授权对照：已拒绝", "Unauthorized control: blocked")
      : result.unauthorizedBlocked === false
        ? tx("未授权对照：未拒绝", "Unauthorized control: not blocked")
        : "";
  const footerParts = [
    result.interfaceKind ? formatInterfaceKind(result.interfaceKind) : "",
    unauthNote,
    !running && result.elapsedMs > 0 ? `${result.elapsedMs} ms` : "",
  ].filter(Boolean);
  return (
    <Panel
      controls={running}
      header={<Text>{tx("独立验证结果", "Direct Verification")}</Text>}
      footer={footerParts.length ? <Text>{footerParts.join(" · ")}</Text> : undefined}
    >
      {rows.map(([label, stage]) => {
        const value = stageValue(stage);
        return (
          <VStack key={label} alignment="leading" spacing={3}>
            <Line
              icon={stageIcon(stage)}
              color={value.color}
              label={label}
              value={value.text}
              valueColor={value.color}
            />
            {stage.detail && stage.status !== "pending" ? (
              <Text font="caption" foregroundStyle={stage.status === "failed" ? "systemRed" : detail}>
                {stage.detail}
              </Text>
            ) : null}
          </VStack>
        );
      })}
      {running ? (
        <Action label={tx("取消验证", "Cancel Verification")} icon="xmark.circle" destructive action={onCancel} />
      ) : null}
    </Panel>
  );
}

export function QuickLink({
  icon,
  label,
  caption,
  destination,
  disabled,
}: {
  icon: string;
  label: string;
  caption: string;
  destination: VirtualNode;
  disabled: boolean;
}) {
  return (
    <NavigationLink destination={destination} disabled={disabled} buttonStyle="plain" frame={{ maxWidth: "infinity" }}>
      <VStack
        alignment="leading"
        spacing={4}
        padding={{ horizontal: 15, vertical: 12 }}
        frame={{ maxWidth: "infinity", minHeight: 105, alignment: "leading" }}
        {...surface(!disabled)}
      >
        <HStack>
          <Image
            systemName={icon}
            font="title2"
            foregroundStyle={disabled ? detail : icon === "speedometer" ? "systemIndigo" : accent}
          />
          <Spacer />
          <Image systemName={disabled ? "lock.fill" : "chevron.right"} font="caption" foregroundStyle={detail} />
        </HStack>
        <Text font="headline" foregroundStyle="label" lineLimit={1} minScaleFactor={0.8}>
          {label}
        </Text>
        <Text font="caption" foregroundStyle={detail} lineLimit={1} minScaleFactor={0.75}>
          {caption}
        </Text>
      </VStack>
    </NavigationLink>
  );
}
