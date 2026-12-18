// 开发者镜像：缓存文件、下载进度、镜像源，以及检查/安装。
//
// 页面不自动连设备，也不改 VPN；安装按钮按需取会话。缺文件由安装流程自动下载。

import { Button, HStack, Image, ProgressView, Spacer, Text, TextField, VStack, useEffect, useState } from "scripting";
import { accent, Action, detail, Page, Panel, success, primaryButton, secondaryButton } from "./Glass";
import { Row, useSession } from "./TunnelState";
import { tx } from "../core/i18n";
import { DEFAULT_DDI_BASE_URL, loadDdiBaseUrl, supportsCryptexImage, type DdiStage } from "../kit/ddi";
import { developerImage, megabytes } from "../kit/developerImage";
import { deviceHub } from "../kit/hub";
import { unsupportedMessage, vpnSupport } from "../kit/apiSupport";

const STAGE_LABEL: Record<DdiStage, [string, string]> = {
  check: ["检查", "Checking"],
  download: ["下载", "Downloading"],
  identify: ["读取设备识别码", "Reading device identifiers"],
  nonce: ["读取 nonce", "Reading nonce"],
  ticket: ["请求 Apple 票据", "Requesting Apple ticket"],
  install: ["安装", "Installing"],
  verify: ["确认", "Verifying"],
};

export function DeveloperImagePage() {
  const [baseUrl, setBaseUrl] = useState(() => loadDdiBaseUrl());
  const [note, setNote] = useState("");
  const [installError, setInstallError] = useState("");
  const [, force] = useState(0);

  useEffect(() => {
    void developerImage.refresh();
    return developerImage.subscribe(() => {
      force((value) => value + 1);
    });
  }, []);

  const { busy: sessionBusy } = useSession();
  const state = developerImage.state;
  const install = state.install;
  const supported = supportsCryptexImage(Device.systemVersion);
  // 下载/删除只靠 HTTP 与文件系统，商店版照旧；只有"检查并安装"需要开发者通道。
  const channel = vpnSupport();

  async function removeFiles() {
    const confirmed = await Dialog.confirm(
      tx(
        "要删除已下载的镜像文件吗？下次需要时会重新下载；设备上已经安装的镜像不受影响。",
        "Delete the downloaded image files? They will be downloaded again when needed. An image already installed on the device is not affected.",
      ),
    );
    if (!confirmed) return;
    await developerImage.deleteFiles();
    setNote(tx("✓ 已删除缓存文件", "✓ Cached files deleted"));
  }

  async function installImage() {
    setInstallError("");
    setNote("");
    try {
      const session = await deviceHub.getNative();
      await developerImage.ensure(session);
      setNote(tx("✓ 开发者镜像已就绪", "✓ Developer image is ready"));
    } catch (error) {
      setInstallError(error instanceof Error ? error.message : String(error));
    }
  }

  function saveSource() {
    setBaseUrl(developerImage.setBaseUrl(baseUrl));
    setNote(tx("✓ 镜像源已保存", "✓ Image source saved"));
  }

  function resetSource() {
    setBaseUrl(developerImage.setBaseUrl(""));
    setNote(tx("✓ 已恢复默认镜像源", "✓ Default source restored"));
  }

  const native = deviceHub.backend === "native";
  const installDisabled = sessionBusy || install.busy || state.busy || !supported || !channel.supported || !native;
  const status = !supported
    ? tx("需要 iOS 26.4+", "Requires iOS 26.4+")
    : !native
      ? tx("挂载镜像需要切换到原生 RSD。", "Select Native RSD to mount the image.")
      : !channel.supported
        ? unsupportedMessage(channel.missing)
        : install.busy
          ? tx("安装中…", "Installing…")
          : install.ready
            ? install.version
            : tx("未检查", "Not checked");

  return (
    <Page title={tx("开发者镜像", "Developer Image")}>
      <Panel
        controls
        footer={
          <Text>
            {tx(
              "安装需要 iOS 26.4 或更高版本。缺少文件时会自动下载，重启设备后需重新挂载。",
              "Requires iOS 26.4 or later. Missing files download automatically. Mount again after restarting the device.",
            )}
          </Text>
        }
      >
        <HStack spacing={13} padding={{ vertical: 8 }}>
          <Image systemName="externaldrive" font="title" foregroundStyle={accent} />
          <VStack alignment="leading" spacing={3}>
            <Text font="headline">{state.ready ? tx("镜像已缓存", "Image Cached") : tx("开发者镜像", "Developer Image")}</Text>
            <Text font="subheadline" foregroundStyle={detail}>
              iOS {Device.systemVersion} · Cryptex1
            </Text>
          </VStack>
          <Spacer />
          {state.ready ? <Image systemName="checkmark.circle.fill" foregroundStyle={success} /> : null}
        </HStack>
        <HStack padding={{ vertical: 5 }}>
          <VStack spacing={4} alignment="leading">
            <Text font="headline">{tx("设备安装", "Installation")}</Text>
            <Text font="caption" foregroundStyle={detail}>
              {status}
            </Text>
          </VStack>
          <Spacer minLength={4} />
          <Button
            title={install.busy ? tx("安装中…", "Installing…") : tx("检查并安装", "Check & Install")}
            buttonStyle={primaryButton}
            disabled={installDisabled}
            action={() => void installImage()}
          />
        </HStack>
        {install.busy ? (
          <HStack>
            <ProgressView />
            <Text font="footnote">
              {tx(...STAGE_LABEL[install.stage ?? "check"])}
              {install.detail ? ` · ${install.detail}` : ""}
            </Text>
          </HStack>
        ) : null}
        {installError || install.failure ? (
          <Text font="footnote" foregroundStyle="systemRed">
            {installError || install.failure}
          </Text>
        ) : null}
      </Panel>

      <Panel
        controls
        header={<Text>{tx("本地缓存", "Local Cache")}</Text>}
        footer={
          <Text>
            {tx(
              "镜像约 18 MB，默认不走蜂窝网络。删除缓存不会卸载已挂载的镜像。",
              "About 18 MB. Cellular downloads are off by default. Deleting the cache leaves the mounted image intact.",
            )}
          </Text>
        }
      >
        <Row label={tx("缓存文件", "Cached Files")} value={`${state.present}/${state.total} · ${megabytes(state.bytes)}`} />
        {state.progress !== null ? (
          <VStack spacing={6}>
            <ProgressView value={state.progress} total={1} progressViewStyle="linear" />
            <Text font="caption">
              {tx("下载中…", "Downloading…")} {Math.round(state.progress * 100)}%
            </Text>
          </VStack>
        ) : null}
        {state.failure ? (
          <Text font="footnote" foregroundStyle="systemRed">
            {state.failure}
          </Text>
        ) : null}
        <Action
          label={
            state.busy
              ? tx("下载中…", "Downloading…")
              : state.ready
                ? tx("文件已就绪", "Files Ready")
                : tx("下载镜像文件", "Download Image")
          }
          icon="arrow.down.circle"
          disabled={state.busy || state.ready}
          action={() => void developerImage.download()}
        />
        {state.present > 0 ? (
          <Action
            label={tx("删除缓存文件", "Delete Cached Files")}
            icon="trash"
            destructive
            disabled={state.busy}
            action={() => void removeFiles()}
          />
        ) : null}
      </Panel>

      <Panel
        controls
        header={<Text>{tx("镜像源", "Image Source")}</Text>}
        footer={
          <Text>
            {tx(
              "仅支持 HTTPS。留空或地址无效时恢复默认，修改来源会保留已有缓存。",
              "HTTPS only. Blank or invalid addresses restore the default. Changing the source keeps cached files.",
            )}
          </Text>
        }
      >
        <TextField
          title={tx("镜像地址", "Source URL")}
          labelsHidden
          axis="vertical"
          lineLimit={5}
          padding={{ vertical: 9 }}
          value={baseUrl}
          prompt={DEFAULT_DDI_BASE_URL}
          keyboardType="URL"
          font="footnote"
          fontDesign="monospaced"
          onChanged={(value: string) => setBaseUrl(value)}
        />
        <HStack spacing={10} padding={{ vertical: 6 }}>
          <Button buttonStyle={secondaryButton} disabled={state.busy || baseUrl === DEFAULT_DDI_BASE_URL} action={resetSource}>
            <Text frame={{ maxWidth: "infinity" }}>{tx("恢复默认", "Restore Default")}</Text>
          </Button>
          <Button buttonStyle={primaryButton} disabled={state.busy} action={saveSource}>
            <Text frame={{ maxWidth: "infinity" }}>{tx("保存镜像源", "Save Source")}</Text>
          </Button>
        </HStack>
        {note ? (
          <Text font="footnote" foregroundStyle={success}>
            {note}
          </Text>
        ) : null}
      </Panel>
    </Page>
  );
}
