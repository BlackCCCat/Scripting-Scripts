// 连接设置只检测本机安装情况，实际连接在使用设备功能时发起。
// 页尾是调试日志：开关、复制、清空。

import { Button, HStack, List, Script, Section, Spacer, Text, Toggle, useEffect, useState } from "scripting";
import { clearDebugLog, debugEcho, debugLogCount, debugLogText, setDebugEcho } from "../core/debug";
import { copyWithFeedback, exportText } from "./common";
import { detectLoopback, type Installation } from "../kit/loopback";

const INSTALL_URL = "https://github.com/BlackCCCat/Scripting-Scripts/tree/main/Loopback";

function LoopbackSection() {
  const [state, setState] = useState<Installation | "checking" | "verifying">("checking");
  const [failed, setFailed] = useState(false);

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
    ? (failed ? "无法打开导入页，请在 Scripting 中手动安装 Loopback。" : "安装完成后，请返回此页重新检测。")
    : state === "unknown" ? "无法读取脚本清单。手动验证会调用 Loopback 查询状态，不会建立隧道。"
    : "配对、回环和 RSD 方式由 Loopback 管理。断开工具箱不会关闭共享隧道。";

  return (
    <Section header={<Text>Loopback</Text>} footer={<Text foregroundStyle="secondaryLabel">{hint}</Text>}>
      <HStack>
        <Text>安装状态</Text>
        <Spacer />
        <Text foregroundStyle={state === "missing" ? "systemOrange" : "secondaryLabel"}>
          {{ checking: "检测中…", verifying: "验证中…", installed: "已安装", missing: "未安装", unknown: "无法检测" }[state]}
        </Text>
      </HStack>
      {state === "missing" ? (
        <Button title="安装 Loopback" systemImage="square.and.arrow.down" action={() => void install()} />
      ) : null}
      <Button
        title={state === "unknown" ? "验证 Loopback" : "重新检测"}
        systemImage="arrow.clockwise"
        disabled={busy}
        action={() => {
          setFailed(false);
          setState(state === "unknown" ? "verifying" : "checking");
        }}
      />
    </Section>
  );
}

export function SettingsPage() {
  const [note, setNote] = useState("");
  const [echo, setEcho] = useState(() => debugEcho());
  /** 条数是环形缓冲里的，不会自己变——进页面时读一次，清空后手动归零。 */
  const [count, setCount] = useState(() => debugLogCount());

  return (
    <List navigationTitle="连接设置" navigationBarTitleDisplayMode="inline" listStyle="insetGroup">
      <LoopbackSection />

      <Section
        header={<Text>调试日志</Text>}
        footer={
          <Text foregroundStyle="tertiaryLabel">
            {note ||
              "日志一直在后台记着，开关只管要不要同时往终端刷——不开也能复制。" +
                "复制出来的已经打码，不含密钥和地址。反馈卡顿、连不上时附上这个。"}
          </Text>
        }
      >
        {/* 开关立刻生效，不用重跑脚本：以前要改一行代码再重来一遍，现场早没了 */}
        <Toggle
          title="输出到终端"
          value={echo}
          onChanged={(on: boolean) => {
            setDebugEcho(on);
            setEcho(on);
            setNote(on ? "✓ 新日志会同时打到 scripting-cli 的终端" : "✓ 已停止往终端刷");
          }}
        />
        {/* 日志动辄上千行，复制粘贴到哪里都截断。导出放在前面 */}
        <Button
          title={`导出成 txt（${count} 条）`}
          systemImage="square.and.arrow.up"
          disabled={count === 0}
          action={() => void exportText("调试日志", debugLogText()).then(setNote)}
        />
        <Button
          title={`复制日志（${count} 条）`}
          systemImage="doc.on.doc"
          disabled={count === 0}
          action={() => {
            copyWithFeedback(debugLogText());
            setNote("✓ 已复制");
          }}
        />
        <Button
          title="清空日志"
          systemImage="trash"
          role="destructive"
          disabled={count === 0}
          action={() => {
            clearDebugLog();
            setCount(0);
            setNote("✓ 已清空");
          }}
        />
      </Section>
    </List>
  );
}
