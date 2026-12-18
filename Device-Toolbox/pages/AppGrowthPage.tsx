import { Button, Chart, HStack, LineChart, List, NavigationLink, Picker, Section, Spacer, Text, VStack, useMemo, useState } from "scripting"
import { displayLocale, tr } from "../core/i18n"
import { baseline, changes, usage, type Metric, type Period, type Snapshot } from "../kit/appGrowth"
import { formatBytes } from "../kit/services"
import { AppRowIcon, type IconQueue } from "./AppRowIcon"
import { useAppRows } from "./useAppRows"
import { pageSurface, toolbarIcon } from "./appearance"

function timestamp(at: number) {
  return new Date(at).toLocaleString(displayLocale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })
}

function total(n: number | null) { return n === null ? "—" : formatBytes(n) }

function AppSamples({ history, id, name, metric }: { history: Snapshot[]; id: string; name: string; metric: Metric }) {
  const samples = history.flatMap(s => {
    const row = s.rows.find(item => item[0] === id)
    return row ? [{ at: s.at, row, value: usage(row, metric) }] : []
  })
  const unit = samples.some(s => (s.value ?? 0) >= 1e9) ? "GB" : "MB"
  const marks = samples.slice().reverse().flatMap(({ at, value }) => value === null ? [] : [{
    label: new Date(at), value: value / (unit === "GB" ? 1e9 : 1e6), foregroundStyle: "systemBlue" as const,
  }])
  const label = metric === "data" ? tr("文稿与数据") : metric === "app" ? tr("安装包") : tr("合计")
  return (
    <List {...pageSurface()} navigationTitle={name} navigationBarTitleDisplayMode="inline" listStyle="insetGroup">
      {marks.length >= 2 ? <Section header={<Text>{label} · {unit}</Text>}>
        <Chart frame={{ height: 140 }} chartXAxis={{ gridLine: false, valueLabel: true }} chartLegend="hidden">
          <LineChart marks={marks} />
        </Chart>
      </Section> : null}
      <Section header={<Text>{id}</Text>}>
        {samples.map(({ at, row }) => (
          <VStack key={at} alignment="leading" spacing={5}>
            <HStack><Text font="subheadline">{timestamp(at)}</Text><Spacer /><Text fontWeight="semibold">{total(usage(row, "total"))}</Text></HStack>
            <Text font="caption" foregroundStyle="secondaryLabel">{tr("安装包 {0} · 文稿与数据 {1}", total(row[2]), total(row[3]))}</Text>
          </VStack>
        ))}
      </Section>
    </List>
  )
}

type Props = { history: Snapshot[]; icons: IconQueue; status: string; onClear: () => void }

export function AppGrowthPage({ history, icons, status, onClear }: Props) {
  const [period, setPeriod] = useState<Period>(0)
  const [metric, setMetric] = useState<Metric>("total")
  const [query, setQuery] = useState("")
  const latest = history[0]
  const before = baseline(history, period)
  const diff = useMemo(() => before && changes(latest, before, metric), [latest, before, metric])
  const keyword = query.trim().toLowerCase()
  const matches = (id: string, name: string) => !keyword || (name + " " + id).toLowerCase().includes(keyword)
  const ranked = useAppRows(diff?.ranked.filter(r => matches(r.id, r.name)) ?? [], keyword)
  const added = useAppRows(diff?.added.filter(([id, name]) => matches(id, name)) ?? [], keyword)
  const removed = useAppRows(diff?.removed.filter(([id, name]) => matches(id, name)) ?? [], keyword)
  async function clear() {
    if (await Dialog.confirm({ title: tr("清除存储快照？"), message: tr("只移除历史统计，不会删除应用或文稿。"), confirmLabel: tr("清除") })) onClear()
  }
  function item(onAppear: (() => void) | undefined, id: string, name: string, caption: string, delta?: number) {
    return (
      <NavigationLink key={id} onAppear={onAppear} destination={<AppSamples history={history} id={id} name={name} metric={metric} />}>
        <HStack spacing={10}>
          <AppRowIcon icons={icons} id={id} size={30} />
          <VStack alignment="leading" spacing={3}>
            <Text lineLimit={1}>{name}</Text>
            <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.7}>{caption}</Text>
          </VStack>
          <Spacer />
          {delta !== undefined ? <Text font="subheadline" fontWeight="semibold" monospacedDigit
            foregroundStyle={delta > 0 ? "systemOrange" : delta < 0 ? "systemGreen" : "secondaryLabel"}>
            {delta === 0 ? "—" : (delta > 0 ? "+" : "−") + formatBytes(Math.abs(delta))}
          </Text> : null}
        </HStack>
      </NavigationLink>
    )
  }
  return (
    <List {...pageSurface()} navigationTitle={tr("存储增长排行")} navigationBarTitleDisplayMode="inline" listStyle="insetGroup"
      searchable={{ value: query, onChanged: setQuery, prompt: tr("搜索名称或 Bundle ID") }}
      toolbar={history.length ? { topBarTrailing: <Button {...toolbarIcon(tr("清除存储快照"), "trash")} action={() => void clear()} /> } : undefined}>
      <Section footer={<Text>{tr("进入应用管理或下拉刷新时记录。按所选时段内最早和最新的快照比较，保留最近两次和 35 天内的每日末次记录。")}</Text>}>
        <Picker title={tr("比较时段")} pickerStyle="segmented" labelsHidden value={period} onChanged={(n: number) => setPeriod(n as Period)}>
          <Text tag={0}>{tr("较上次")}</Text><Text tag={7}>{tr("近 7 天")}</Text><Text tag={30}>{tr("近 30 天")}</Text>
        </Picker>
        <Picker title={tr("统计项目")} pickerStyle="menu" value={metric} onChanged={(v: string) => setMetric(v as Metric)}>
          <Text tag="total">{tr("合计")}</Text><Text tag="data">{tr("文稿与数据")}</Text><Text tag="app">{tr("安装包")}</Text>
        </Picker>
        {status ? <Text font="footnote" foregroundStyle="secondaryLabel">{status}</Text> : null}
        {latest ? <VStack alignment="leading" spacing={4}>
          {before ? <Text font="footnote" foregroundStyle="secondaryLabel">{tr("对比 {0}", timestamp(before.at))}</Text> : null}
          <Text font="footnote">{tr("最新 {0}", timestamp(latest.at))}</Text>
        </VStack> : null}
      </Section>
      {!diff ? <Section><Text foregroundStyle="secondaryLabel">{latest
        ? tr("还需要同一时段的另一份快照。稍后回到应用管理下拉刷新即可比较。")
        : tr("等待首次完整统计。在应用管理下拉刷新可以重新采集。")}</Text></Section> : (
        <Section header={<Text>{tr("按增长量排序 · {0}", ranked.total)}</Text>}
          footer={diff.missing ? <Text>{tr("{0} 个应用缺少可比大小，已跳过。", diff.missing)}</Text> : undefined}>
          {ranked.rows.length ? ranked.rows.map((r, i) => item(ranked.onAppear(i), r.id, r.name, formatBytes(r.from) + " → " + formatBytes(r.to), r.delta))
            : <Text foregroundStyle="secondaryLabel">{tr("没有可比较的应用")}</Text>}
        </Section>
      )}
      {added.rows.length ? <Section header={<Text>{tr("新增应用")}</Text>}>{added.rows.map((r, i) => item(added.onAppear(i), r[0], r[1], total(usage(r, metric))))}</Section> : null}
      {removed.rows.length ? <Section header={<Text>{tr("不再列出的应用")}</Text>}>{removed.rows.map((r, i) => item(removed.onAppear(i), r[0], r[1], total(usage(r, metric))))}</Section> : null}
    </List>
  )
}
