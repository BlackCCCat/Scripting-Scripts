import { pageSurface } from "./appearance";
import { tr } from "../core/i18n";
import { chooseLanguage, refreshLanguage } from "../core/language";
import { useLanguage } from "./useLanguage";
// 连接设置只检测本机安装情况，实际连接在使用设备功能时发起。
// 调试日志和缓存管理均在本地处理。

import { Button, HStack, Image, List, NamespaceReader, Picker, Script, Section, Spacer, Text, Toggle, useEffect, useState } from "scripting";
import { cacheSizeText, cacheSummary } from "../kit/cache";
import { connectionReport } from "./connectionReport";
import { CachePage } from "./CachePage";
import { ZoomLink } from "./dashboard/ZoomLink";
import { clearDebugLog, debugEcho, debugLogCount, debugLogText, setDebugEcho } from "../core/debug";
import { copyWithFeedback, exportText } from "./common";
import { detectLoopback, type Installation } from "../kit/loopback";

const INSTALL_URL = "https://github.com/BlackCCCat/Scripting-Scripts/tree/main/Loopback";

function LoopbackSection() {
  useLanguage();
  const [state, setState] = useState<Installation | "checking" | "verifying">("checking");
  const [failed, setFailed] = useState(false);
  const [inspecting, setInspecting] = useState(false);

  async function inspect() {
    setInspecting(true);
    try {
      await QuickLook.previewText(await connectionReport());
    } catch {
      await Dialog.alert({ message: tr("无法预览连接诊断") });
    } finally {
      setInspecting(false);
    }
  }

  const busy = state === "checking" || state === "verifying";
  useEffect(() => {
    if (!busy) return;
    let active = true;
    void detectLoopback(state === "verifying").then(result => { if (active) setState(result); });
    return () => { active = false; };
  }, [state]);

  async function install() {
    try {
      const url = Script.createImportScriptsURLScheme([INSTALL_URL]);
      if (await Safari.openURL(url)) return;
    } catch {}
    setFailed(true);
  }

  const hint = state === "missing"
    ? (failed ? tr("无法打开导入页，请在 Scripting 中手动安装 Loopback。") : tr("安装完成后，请返回此页重新检测。"))
    : state === "unknown" ? tr("无法读取脚本清单。手动验证会调用 Loopback 查询状态，不会建立隧道。")
    : tr("配对、回环和 RSD 方式由 Loopback 管理。断开工具箱不会关闭共享隧道。");

  return (
    <Section header={<Text>Loopback</Text>} footer={<Text foregroundStyle="secondaryLabel">{hint}</Text>}>
      <HStack>
        <Image systemName="link" foregroundStyle="systemBlue" />
        <Text>{tr("安装状态")}</Text>
        <Spacer />
        {state === "installed" ? <Image systemName="checkmark.circle.fill" foregroundStyle="systemGreen" /> : null}
        <Text foregroundStyle={state === "missing" ? "systemOrange" : "secondaryLabel"}>
          {{ checking: tr("检测中…"), verifying: tr("验证中…"), installed: tr("已安装"), missing: tr("未安装"), unknown: tr("无法检测") }[state]}
        </Text>
      </HStack>
      {state === "missing" ? (
        <Button title={tr("打开 Loopback 导入页")} systemImage="square.and.arrow.down" action={() => void install()} />
      ) : null}
      <Button
        title={state === "unknown" ? tr("验证 Loopback") : tr("重新检测")}
        systemImage="arrow.clockwise"
        disabled={busy}
        action={() => {
          setFailed(false);
          setState(state === "unknown" ? "verifying" : "checking");
        }}
      />
      <Button title={tr("连接诊断")} systemImage="waveform.path.ecg"
        disabled={inspecting} action={() => void inspect()} />
    </Section>
  );
}

function CacheLink() {
  useLanguage();
  const [size, setSize] = useState("");
  return (
    <NamespaceReader>
      {namespace => (
        <ZoomLink id="cache" namespace={namespace} destination={<CachePage />}>
          <HStack onAppear={() => {
            void cacheSummary().then(entries => setSize(cacheSizeText(entries))).catch(() => setSize(""));
          }}>
            <Image systemName="externaldrive.fill" foregroundStyle="secondaryLabel" />
            <Text>{tr("缓存管理")}</Text>
            <Spacer />
            <Text foregroundStyle="secondaryLabel">{size}</Text>
          </HStack>
        </ZoomLink>
      )}
    </NamespaceReader>
  );
}

export function SettingsPage() {
  const { choice, locale } = useLanguage();
  const [note, setNote] = useState("");
  const [echo, setEcho] = useState(() => debugEcho());
  /** 条数是环形缓冲里的，不会自己变——进页面时读一次，清空后手动归零。 */
  const [count, setCount] = useState(() => debugLogCount());

  return (
    <List {...pageSurface()} key={locale} onAppear={refreshLanguage} navigationTitle={tr("连接设置")} navigationBarTitleDisplayMode="inline" listStyle="insetGroup">
      <LoopbackSection />

      <Section
        header={<Text>{tr("调试日志")}</Text>}
        footer={
          <Text foregroundStyle="tertiaryLabel">
            {note ||
              tr("关闭终端输出后仍会记录日志。导出的内容会隐藏密钥和地址。")}
          </Text>
        }
      >
        <Toggle
          title={tr("输出到终端")}
          value={echo}
          onChanged={(on: boolean) => {
            setDebugEcho(on);
            setEcho(on);
            setNote(on ? tr("✓ 新日志会同时打到 scripting-cli 的终端") : tr("✓ 已停止往终端刷"));
          }}
        />
        <Button
          title={tr("预览日志")}
          systemImage="doc.text.magnifyingglass"
          disabled={count === 0}
          action={() => void QuickLook.previewText(debugLogText()).catch(() => setNote(tr("无法预览日志")))}
        />
        <Button
          title={tr("导出成 txt（{0} 条）", count)}
          systemImage="square.and.arrow.up"
          disabled={count === 0}
          action={() => void exportText(tr("调试日志"), debugLogText()).then(setNote)}
        />
        <Button
          title={tr("复制日志（{0} 条）", count)}
          systemImage="doc.on.doc"
          disabled={count === 0}
          action={() => {
            copyWithFeedback(debugLogText());
            setNote(tr("✓ 已复制"));
          }}
        />
        <Button
          title={tr("清空日志")}
          systemImage="trash"
          role="destructive"
          disabled={count === 0}
          action={() => {
            clearDebugLog();
            setCount(0);
            setNote(tr("✓ 已清空"));
          }}
        />
      </Section>
      <Section header={<Text>{tr("维护")}</Text>}>
        <CacheLink />
      </Section>
      <Section header={<Text>{tr("语言")}</Text>}>
        <Picker title={tr("界面语言")} pickerStyle="menu" value={choice}
          onChanged={(value: string) => {
            setNote(chooseLanguage(value) ? "" : tr("无法保存语言设置，请重试。"));
          }}>
          <Text tag="system">{tr("跟随系统")}</Text>
          <Text tag="zh">简体中文</Text>
          <Text tag="zh-Hant">繁體中文</Text>
          <Text tag="en">English</Text>
        </Picker>
      </Section>
    </List>
  );
}
