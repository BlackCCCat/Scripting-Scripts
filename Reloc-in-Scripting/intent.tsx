import { Intent, Navigation, Script } from "scripting";
import { App } from "./index";
import { parseAndConvertToMapCoord } from "./utils/coords";
import { parseRelocCommand } from "./utils/commands";
import { requestMainScriptStop } from "./utils/remote_stop";
import { formatText, getStrings, loadActiveLanguage } from "./utils/i18n";

function sharedInput(): string {
  return Intent.urlsParameter?.[0]?.trim() || Intent.textsParameter?.[0]?.trim() || "";
}

/** 快捷指令参数：字典（JSON）或文本命令；返回 null 表示按「共享位置」处理。 */
function commandInput() {
  const p = Intent.shortcutParameter;
  if (p && (p.type === "json" || p.type === "text")) {
    const cmd = parseRelocCommand(p.value);
    if (cmd) return cmd;
  }
  return parseRelocCommand(Intent.textsParameter?.[0] ?? "");
}

async function run() {
  const t = getStrings(loadActiveLanguage()).intent;
  const command = commandInput();

  if (command?.kind === "stop") {
    const failure = await requestMainScriptStop();
    Script.exit(Intent.text(failure === null ? t.stopped : failure));
    return;
  }
  if (command) {
    await Navigation.present({
      element: <App command={command} />,
      modalPresentationStyle: "fullScreen",
    });
    Script.exit();
    return;
  }

  const raw = sharedInput();
  if (!raw) {
    Script.exit(Intent.text(t.noShareInput));
    return;
  }

  let shared: { latitude: number; longitude: number; altitude?: number; name?: string };
  try {
    const parsed = await parseAndConvertToMapCoord(raw);
    shared = {
      latitude: parsed.latitude,
      longitude: parsed.longitude,
      altitude: parsed.altitude,
      name: parsed.name || undefined,
    };
  } catch (error) {
    Script.exit(
      Intent.text(formatText(t.parseShareFailed, error instanceof Error ? error.message : String(error))),
    );
    return;
  }

  await Navigation.present({
    element: <App shared={shared} />,
    modalPresentationStyle: "fullScreen",
  });
  Script.exit();
}

void run();
