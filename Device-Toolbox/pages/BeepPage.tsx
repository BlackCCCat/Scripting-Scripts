import { tr } from "../core/i18n";
import { pageSurface } from "./appearance";
// 通话录音提示音：把「开始录音 / 结束录音」的系统提示音换成静音，或者还原回原声。
//
// 这一页不自动连设备、也不自动读设备上的文件：那两个文件在媒体域之外，读写都要走
// Airlift 那条链（一次检查要跑好几轮隧道，几十秒），所以状态直接用上次操作记在
// Storage 里的结果，想知道设备上的真实情况得手动点「重新检查」。

import { Button, HStack, List, Section, Spacer, Text, VStack, useRef, useState } from "scripting";
import { describeError } from "../core/debug";
import {
  applySilentTones,
  TONE_BACKUP_FOLDER,
  TONE_FILES,
  hasToneBackup,
  inspectTones,
  loadToneMode,
  rescueTones,
  restoreOriginalTones,
  type ToneMode,
} from "../kit/airbeep";
import { deviceHub } from "../kit/hub";
import { isTunnelDropped } from "../kit/session";

function modeText(mode: ToneMode): string {
  if (mode === "silent") return tr("已静音");
  if (mode === "original") return tr("系统原声");
  return tr("未知");
}

/** 隧道断开时的提示：改过设备的那两个动作要多提醒一句，状态可能停在中间。 */
function tunnelLostText(action: string): string {
  return action === "silent" || action === "restore"
    ? tr("连接中断，设备上的更改可能尚未完成。重新连接后请检查设备状态。")
    : tr("连接断开了（锁屏、熄屏、切网络都会断）。再点一次按钮会自动重连。");
}

/** 「标签 + 值」一行。 */
function StateRow({ label, value }: { label: string; value: string }) {
  return (
    <HStack frame={{ maxWidth: "infinity" }}>
      <Text>{label}</Text>
      <Spacer />
      <Text foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle">
        {value}
      </Text>
    </HStack>
  );
}

export function BeepPage() {
  const [mode, setMode] = useState<ToneMode>(() => loadToneMode());
  const [backedUp, setBackedUp] = useState(() => hasToneBackup());
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [detail, setDetail] = useState<string[]>([]);
  /** 最近几条进度。失败时留在页面上，好知道它做到哪一步、有没有把原声写回去。 */
  const recent = useRef<string[]>([]);

  function report(message: string): void {
    setBusy(message);
    recent.current = [...recent.current, message].slice(-6);
  }

  /** 四个动作共用：连设备 → 干活 → 刷新本页状态；异常统一落到 problem。 */
  async function run(action: "silent" | "restore" | "check" | "rescue") {
    setBusy(tr("连接设备…"));
    setNotice("");
    setProblem("");
    setDetail([]);
    recent.current = [];
    try {
      const session = await deviceHub.get(report);
      if (action === "silent") {
        await applySilentTones(session, report);
        setNotice(tr("录音提示音已静音。请重新检查设备状态以确认。"));
      } else if (action === "restore") {
        await restoreOriginalTones(session, report);
        setNotice(tr("已还原系统原声。请重新检查设备状态以确认。"));
      } else if (action === "rescue") {
        const rescue = await rescueTones(session, report);
        setDetail([...recent.current, ...rescue.lines]);
        if (rescue.recovered > 0) setNotice(tr("救回 {0} 个文件，已写回设备。", rescue.recovered));
        else setNotice(tr("扫描完成。"));
      } else {
        const tones = await inspectTones(session, report);
        setMode(tones.mode);
        // recent.current 包含完整 log（含具体错误），tones.lines 是结论；全部显示
        setDetail([...recent.current, ...tones.lines]);
        setNotice(tr("检查完成。"));
      }
    } catch (failure) {
      setProblem(isTunnelDropped(failure) ? tunnelLostText(action) : describeError(failure));
      setDetail(recent.current);
    } finally {
      setMode(loadToneMode());
      setBackedUp(hasToneBackup());
      setBusy("");
    }
  }

  /** 静音前先问一句：这一步会动设备上的系统文件。 */
  async function confirmSilent() {
    const ok = await Dialog.confirm({
      title: tr("静音录音提示音"),
      message: tr("此操作会在本机备份原声并更改系统提示音。通话录音开始和结束时，通话双方可能听不到录音提示。请确保所有人都已知情并同意。"),
    });
    if (ok === true) await run("silent");
  }

  async function confirmRestore() {
    const ok = await Dialog.confirm({
      title: tr("还原系统原声"),
      message: tr("会把本机备份的两个原声文件写回设备，恢复录音开始和结束时的提示音。"),
    });
    if (ok === true) await run("restore");
  }

  return (
    <List {...pageSurface()} navigationTitle={tr("通话录音提示音")} navigationBarTitleDisplayMode="inline" listStyle="insetGroup">
      <Section
        header={<Text>{tr("状态")}</Text>}
        footer={<Text foregroundStyle="tertiaryLabel">{tr("「未知」表示本机尚未记录结果。重新检查可读取设备当前状态。")}</Text>}
      >
        <StateRow label={tr("当前提示音")} value={modeText(mode)} />
        <StateRow label={tr("原声备份")} value={backedUp ? tr("已备份") : tr("未备份")} />
      </Section>

      <Section
        header={<Text>{tr("操作")}</Text>}
        footer={
          <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <Text font={12} foregroundStyle="secondaryLabel">
              {tr("静音会影响录音开始和结束时的系统播报。")}
            </Text>
            <Text font={12} foregroundStyle="secondaryLabel">
              {tr("还原需要本机保存的原声备份。")}
            </Text>
            <Text foregroundStyle="tertiaryLabel">
              {tr("如果操作中断，原声文件可能仍留在临时目录。「抢救残留」用于找回这些文件。")}
            </Text>
            <Text foregroundStyle="tertiaryLabel">
              {tr("写入后不会自动读回验证。状态栏显示上次操作的结果，重新检查才会读取设备的当前状态。")}
            </Text>
            <Text foregroundStyle="tertiaryLabel">
              {tr("锁屏或切换网络可能中断设备同步。")}
            </Text>
          </VStack>
        }
      >
        <Button action={() => void confirmSilent()}>
          <HStack spacing={12} frame={{ maxWidth: "infinity" }}>
            <Text>{tr("静音录音提示音")}</Text>
            <Spacer />
            {mode === "silent" ? <Text font={13} foregroundStyle="secondaryLabel">{tr("已经是静音")}</Text> : null}
          </HStack>
        </Button>
        <Button action={() => void confirmRestore()}>
          <HStack spacing={12} frame={{ maxWidth: "infinity" }}>
            <Text foregroundStyle={backedUp ? "label" : "tertiaryLabel"}>{tr("还原系统原声")}</Text>
            <Spacer />
            <Text font={13} foregroundStyle="secondaryLabel">{backedUp ? "" : tr("没有备份")}</Text>
          </HStack>
        </Button>
        <Button action={() => void run("check")}>
          <HStack spacing={12} frame={{ maxWidth: "infinity" }}>
            <Text>{tr("重新检查设备状态")}</Text>
            <Spacer />
            <Text font={13} foregroundStyle="secondaryLabel">{tr("读一遍两个文件")}</Text>
          </HStack>
        </Button>
        <Button action={() => void run("rescue")}>
          <HStack spacing={12} frame={{ maxWidth: "infinity" }}>
            <Text>{tr("抢救残留")}</Text>
            <Spacer />
            <Text font={13} foregroundStyle="secondaryLabel">{tr("读不到时先点这个")}</Text>
          </HStack>
        </Button>
      </Section>

      {busy || notice || problem || detail.length > 0 ? (
        <Section header={<Text>{tr("最近一次操作")}</Text>}>
          <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            {busy ? <Text foregroundStyle="secondaryLabel">{busy}</Text> : null}
            {notice ? <Text font={13} foregroundStyle="systemGreen">{notice}</Text> : null}
            {problem ? <Text font={13} foregroundStyle="systemRed">{problem}</Text> : null}
            {detail.map((line, i) => (
              <Text key={i} font={13} foregroundStyle="secondaryLabel">
                {line}
              </Text>
            ))}
          </VStack>
        </Section>
      ) : null}

      <Section header={<Text>{tr("说明")}</Text>}>
        <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font={13} foregroundStyle="secondaryLabel">
            {tr("此处只涉及系统通话录音播报，不影响铃声、短信提示音或通话本身。")}
          </Text>
          <Text font={13} foregroundStyle="secondaryLabel">
            {tr("原声备份在本机「文件」App ▸ Scripting ▸ {0}，还原时用的是这份。", TONE_BACKUP_FOLDER)}
          </Text>
          {TONE_FILES.map((file) => (
            <VStack key={file.name} alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <Text font={13}>{file.name}</Text>
              <Text font={12} foregroundStyle="tertiaryLabel" lineLimit={2} truncationMode="middle">
                {file.path}
              </Text>
            </VStack>
          ))}
          <Text font={12} foregroundStyle="tertiaryLabel">
            {tr("这个功能的思路来自 @Waa404，这里在他的基础上重写了实现；协议细节参考了 idevice 和 pymobiledevice3。")}
          </Text>
        </VStack>
      </Section>
    </List>
  );
}
