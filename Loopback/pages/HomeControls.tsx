import { Button, Picker, Script, Section, Text } from "scripting";
import { language, setLanguage, tx } from "../core/i18n";
import { backendTitle, mode, setMode } from "../kit/backend";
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
  return (
    <Picker
      title={tx("RSD 连接方式", "RSD Method")}
      value={mode()}
      disabled={connectionLocked()}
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
  );
}

export function LanguageSection({ refresh }: RefreshProps) {
  return (
    <Section header={<Text>{tx("语言", "Language")}</Text>}>
      <Picker
        title={tx("界面语言", "Display Language")}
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
    </Section>
  );
}
