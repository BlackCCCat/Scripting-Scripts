import { pageSurface } from "./appearance";
import { tr } from "../core/i18n";
// 硬件树：IORegistry 里能翻出什么。
//
// MobileGestalt 在 iOS 27 上被停用之后，这是剩下唯一能看到硬件内情的路。
// 预设那些类名**是猜的**，查不到是常态——IOKit 的类名按芯片代次会变。
// 所以界面上把「没有这个节点」和「出错」分开显示，前者不算失败。
//
// 只读：只发 IORegistry 查询。

import {
  Button,
  HStack,
  Image,
  List,
  NavigationLink,
  ProgressView,
  Section,
  Spacer,
  Text,
  TextField,
  VStack,
  useState,
} from "scripting";
import { describeError } from "../core/debug";
import { deviceHub } from "../kit/hub";
import {
  IO_PRESETS,
  isRegistryKey,
  queryText,
  readRegistry,
  resultsText,
  type RegistryQuery,
  type RegistryResult,
} from "../kit/ioregistry";
import { RawListPage } from "./RawListPage";
import { copyWithFeedback, exportText } from "./common";

/** 自己加的节点名存着，下次进来还在。 */
const CUSTOM_KEY = "ioRegistryCustom";

function loadCustom(): string[] {
  const saved = Storage.get<string[]>(CUSTOM_KEY);
  return Array.isArray(saved) ? saved.filter((name) => typeof name === "string" && isRegistryKey(name)) : [];
}

export function HardwarePage() {
  const [results, setResults] = useState<Map<string, RegistryResult>>(new Map());
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [custom, setCustom] = useState<string[]>(() => loadCustom());
  const [draft, setDraft] = useState("");

  const customEntries: RegistryQuery[] = custom.map((name) => ({ label: name, entryClass: name }));
  const allEntries = [...IO_PRESETS.flatMap((group) => group.entries), ...customEntries];

  async function query(entries: RegistryQuery[]) {
    if (busy) return;
    setBusy(tr("连接设备…"));
    setNote("");
    try {
      const found = await readRegistry(await deviceHub.get(), entries, (done, total, label) =>
        setBusy(label ? tr("查 {0}（{1}/{2}）…", label, done + 1, total) : tr("收尾…")),
      );
      setResults((current) => new Map([...current, ...found.map((item) => [queryText(item.query), item] as const)]));
      const hit = found.filter((item) => item.rows.length > 0).length;
      setNote(tr("查了 {0} 个，{1} 个有内容", found.length, hit));
    } catch (error) {
      setNote(tr("查不动：{0}", describeError(error)));
    } finally {
      setBusy("");
    }
  }

  function addCustom() {
    const name = draft.trim();
    if (!isRegistryKey(name)) {
      setNote(tr("节点名只能是字母开头的字母、数字、下划线。"));
      return;
    }
    if (custom.includes(name)) {
      setNote(tr("「{0}」已经在列表里了。", name));
      return;
    }
    const next = [...custom, name];
    setCustom(next);
    Storage.set(CUSTOM_KEY, next);
    setDraft("");
    void query([{ label: name, entryClass: name }]);
  }

  const done = [...results.values()];
  const hit = done.filter((item) => item.rows.length > 0);

  function Row({ entry }: { entry: RegistryQuery }) {
    const result = results.get(queryText(entry));
    const body = (
      <HStack spacing={10}>
        <Image
          systemName={
            !result ? "circle" : result.rows.length > 0 ? "checkmark.circle.fill" : result.error ? "exclamationmark.triangle" : "minus.circle"
          }
          foregroundStyle={
            !result ? "tertiaryLabel" : result.rows.length > 0 ? "systemGreen" : result.error ? "systemOrange" : "tertiaryLabel"
          }
          frame={{ width: 24 }}
        />
        <VStack alignment="leading" spacing={2}>
          <Text foregroundStyle="label" lineLimit={1}>
            {entry.label}
          </Text>
          <Text font="caption2" fontDesign="monospaced" foregroundStyle="tertiaryLabel" lineLimit={1}>
            {queryText(entry)}
          </Text>
        </VStack>
        <Spacer />
        <Text font="caption" foregroundStyle="secondaryLabel">
          {!result ? "" : result.rows.length > 0 ? tr("{0} 项", result.rows.length) : result.error ? tr("出错") : tr("没有")}
        </Text>
      </HStack>
    );
    return result && result.rows.length > 0 ? (
      <NavigationLink destination={<RawListPage title={entry.label} rows={result.rows} />}>{body}</NavigationLink>
    ) : (
      <Button action={() => void query([entry])}>{body}</Button>
    );
  }

  return (
    <List {...pageSurface()} navigationTitle={tr("硬件树")} navigationBarTitleDisplayMode="inline" listStyle="insetGroup">
      <Section
        footer={
          <Text foregroundStyle="tertiaryLabel">
            {note ||
              tr("IORegistry 是设备的硬件树。预设的类名是按通行叫法猜的，") +
                tr("查不到很正常——IOKit 的类名按芯片代次会变。点一行单查，有内容的点进去看。")}
          </Text>
        }
      >
        {busy ? (
          <HStack spacing={10}>
            <ProgressView />
            <Text foregroundStyle="secondaryLabel" lineLimit={1}>
              {busy}
            </Text>
          </HStack>
        ) : (
          <Button
            title={tr("全部查一遍（{0} 个）", allEntries.length)}
            systemImage="play.circle"
            action={() => void query(allEntries)}
          />
        )}
        {hit.length > 0 && !busy
          ? [
              <Button
                key="export"
                title={tr("导出成 txt")}
                systemImage="square.and.arrow.up"
                action={() => void exportText(tr("硬件树"), resultsText(done)).then(setNote)}
              />,
              <Button
                key="copy"
                title={tr("复制（{0} 个有内容）", hit.length)}
                systemImage="doc.on.doc"
                action={() => copyWithFeedback(resultsText(done))}
              />,
            ]
          : null}
      </Section>

      {IO_PRESETS.map((group) => (
        <Section key={group.title} header={<Text>{group.title}</Text>}>
          {group.entries.map((entry) => (
            <Row key={queryText(entry)} entry={entry} />
          ))}
        </Section>
      ))}

      <Section
        header={<Text>{tr("自己加节点")}</Text>}
        footer={
          <Text foregroundStyle="tertiaryLabel">
            {tr("按 IOKit 类名查询，添加后立即读取。可从已有节点的 IOClass、IOProviderClass 或 IONameMatched 中查找名称，也可试用 isp、bluetooth 等节点名。")}
          </Text>
        }
      >
        <HStack>
          <TextField title="" value={draft} prompt={tr("IOKit 类名")} onChanged={setDraft} />
          <Button title={tr("加")} action={addCustom} disabled={draft.trim().length === 0} />
        </HStack>
        {customEntries.map((entry) => (
          <Row key={queryText(entry)} entry={entry} />
        ))}
      </Section>
    </List>
  );
}
