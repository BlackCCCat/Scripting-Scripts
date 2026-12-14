import { AppEvents, Button, HStack, Image, Script, Section, Spacer, Text, useEffect, useRef, useState, type ScenePhase } from "scripting";
import { LOOPBACK_SOURCE, loopbackInstalled } from "../core/loopback_access";

export function SettingsConnection() {
  const [installed, setInstalled] = useState<boolean | null | undefined>(undefined);
  const [hint, setHint] = useState("");
  const revision = useRef(0);

  async function refresh() {
    const request = ++revision.current;
    setHint("");
    setInstalled(undefined);
    const result = await loopbackInstalled();
    if (request === revision.current) setInstalled(result);
  }

  useEffect(() => {
    void refresh();
    const listener = (phase: ScenePhase) => {
      if (phase === "active") void refresh();
    };
    AppEvents.scenePhase.addListener(listener);
    return () => {
      revision.current++;
      AppEvents.scenePhase.removeListener(listener);
    };
  }, []);

  async function download() {
    const request = revision.current;
    try {
      if (await Safari.openURL(Script.createImportScriptsURLScheme([LOOPBACK_SOURCE]))) return;
    } catch {
      // 部分运行环境无法打开导入链接。
    }
    if (request === revision.current) setHint("无法打开导入页，请在 Scripting 脚本库中搜索 Loopback。");
  }

  return (
    <Section header={<Text>连接</Text>} footer={
      <Text foregroundStyle="secondaryLabel">
        {hint || (installed === null ? "无法读取脚本列表，请重试。仍可尝试连接。" :
          "设备配对和连接由 Loopback 管理。")}
      </Text>
    }>
      {installed === false ? (
        <Button title="请下载 Loopback" systemImage="arrow.down.circle" action={download} />
      ) : (
        <HStack>
          <Image systemName="point.3.connected.trianglepath.dotted" foregroundStyle="systemBlue" />
          <Text>Loopback</Text>
          <Spacer />
          {installed === true ? (
            <Text foregroundStyle="systemGreen">可用</Text>
          ) : (
            <Text foregroundStyle="secondaryLabel">{installed === null ? "无法检测" : "检测中…"}</Text>
          )}
        </HStack>
      )}
      {installed === null || installed === false ? (
        <Button title="重新检测" systemImage="arrow.clockwise" action={refresh} />
      ) : null}
    </Section>
  );
}
