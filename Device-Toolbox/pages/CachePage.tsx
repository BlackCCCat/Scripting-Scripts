import { pageSurface } from "./appearance";
import { tr } from "../core/i18n";
import { Button, HStack, List, ProgressView, Section, Spacer, Text, useEffect, useState } from "scripting";
import { describeError } from "../core/debug";
import { cacheSizeText, cacheSummary, clearAllCaches, type CacheEntry } from "../kit/cache";

export function CachePage() {
  const [entries, setEntries] = useState<CacheEntry[] | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");

  async function refresh() {
    setError("");
    try {
      setEntries(await cacheSummary());
    } catch (error) {
      setEntries(null);
      setError(tr("读不到缓存信息：{0}", describeError(error)));
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function clear() {
    if (working) return;
    const ok = await Dialog.confirm({
      title: tr("清除全部缓存？"),
      message:
        tr("会删掉 App 图标和占用空间的统计，下次打开时重新从设备读。 Loopback 的配对记录和工具箱的主屏备份不受影响。"),
      confirmLabel: tr("清除"),
    });
    if (!ok) return;
    setWorking(true);
    setError("");
    try {
      await clearAllCaches();
      await refresh();
    } catch (error) {
      setError(tr("清除失败：{0}", describeError(error)));
    } finally {
      setWorking(false);
    }
  }

  const empty = entries !== null && entries.every((entry) => (entry.bytes ?? 0) === 0 && entry.detail === "没有缓存");

  return (
    <List {...pageSurface()} navigationTitle={tr("缓存管理")} navigationBarTitleDisplayMode="inline" listStyle="insetGroup">
      <Section
        footer={
          <Text foregroundStyle={error ? "systemRed" : "tertiaryLabel"}>
            {error || tr("图标和占用空间会存下来，下次打开直接用，不用每次重读。清掉之后会重新从设备取。")}
          </Text>
        }
      >
        {entries === null && error ? (
          <Button title={tr("重新统计")} systemImage="arrow.clockwise" action={() => void refresh()} />
        ) : entries === null ? (
          <HStack spacing={10}>
            <ProgressView />
            <Text foregroundStyle="secondaryLabel">{tr("统计中…")}</Text>
          </HStack>
        ) : (
          entries.map((entry) => (
            <HStack key={entry.name}>
              <Text>{entry.name}</Text>
              <Spacer />
              <Text foregroundStyle="secondaryLabel">
                {entry.bytes !== null && entry.bytes > 0 ? `${entry.detail} · ${cacheSizeText([entry])}` : entry.detail === "没有缓存" ? tr("没有缓存") : entry.detail}
              </Text>
            </HStack>
          ))
        )}
        {working ? (
          <HStack spacing={10}>
            <ProgressView />
            <Text foregroundStyle="secondaryLabel">{tr("清除中…")}</Text>
          </HStack>
        ) : entries ? (
          <Button
            title={!empty ? tr("清除全部缓存（{0}）", cacheSizeText(entries)) : tr("清除全部缓存")}
            systemImage="trash"
            role="destructive"
            disabled={empty}
            action={() => void clear()}
          />
        ) : null}
      </Section>
    </List>
  );
}
