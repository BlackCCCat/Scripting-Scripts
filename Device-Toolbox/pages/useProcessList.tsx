import {
  Button, HStack, Image, Picker, Section, Spacer, Text, VStack, useMemo, useState, type Color,
} from "scripting"
import type { DeviceSession } from "rsd-sdk"
import { tr } from "../core/i18n"
import { processRanking, searchProcesses, type ProcessSample } from "../kit/processes"
import { formatBytes } from "../kit/services"
import { useProcessIcons } from "../sdk/views/useProcessIcons"
import { actionStyle } from "./appearance"
import { ProcessDetailPage } from "./ProcessDetailPage"

export function cpuColor(percent: number | null): Color {
  if (percent === null) return "secondaryLabel"
  if (percent >= 80) return "systemRed"
  if (percent >= 50) return "systemOrange"
  return "systemGreen"
}

export function useProcessList(session: DeviceSession, processes: ProcessSample[] | undefined, scope: "apps" | "all") {
  const preferApps = scope === "apps"
  const [query, setQuery] = useState("")
  const [expanded, setExpanded] = useState(false)
  const [sort, setSort] = useState(preferApps ? "memory" : "cpu")
  const [selected, setSelected] = useState<ProcessSample | null>(null)
  const memoryFirst = sort === "memory"
  const { rows, appsOnly } = useMemo(
    () => processRanking(processes ?? [], preferApps, memoryFirst),
    [processes, preferApps, memoryFirst],
  )
  const searching = !!query.trim()
  const limit = preferApps ? 5 : 12
  const visible = searching ? searchProcesses(rows, query) : expanded ? rows : rows.slice(0, limit)
  const iconFor = useProcessIcons(session, visible)
  const title = searching ? tr("匹配的进程 · {0}", visible.length)
    : !memoryFirst ? tr("CPU 占用排行")
    : preferApps ? (appsOnly ? tr("应用内存") : tr("进程内存")) : tr("内存占用排行")
  const note = appsOnly ? tr("仅显示应用主进程，不合并扩展或共享服务。")
    : preferApps ? tr("未识别到应用主进程，当前显示全部进程。") : tr("点按进程查看 CPU 和内存曲线。")

  const section = rows.length || searching ? (
    <Section header={<Text>{title}</Text>} footer={<Text>{note}</Text>}>
      <Picker title={tr("进程排序")} pickerStyle="segmented" labelsHidden value={sort} onChanged={setSort}>
        <Text tag="cpu">{tr("CPU 占用")}</Text>
        <Text tag="memory">{tr("内存占用")}</Text>
      </Picker>
      {!visible.length ? <Text foregroundStyle="secondaryLabel">{tr("没有匹配的进程")}</Text> : null}
      {visible.map(row => {
        const name = preferApps && row.appName ? row.appName : row.name
        const alias = name === row.name ? row.appName : row.name
        const cpu = row.cpuPercent == null ? "—" : `${row.cpuPercent}%`
        const memory = row.memoryBytes == null ? "—" : formatBytes(row.memoryBytes)
        return (
          <Button key={row.pid} buttonStyle="plain" action={() => setSelected(row)}>
            <HStack spacing={10} contentShape="rect" frame={{ minHeight: 44 }}>
              {iconFor(row)}
              <VStack alignment="leading" spacing={2}>
                <Text lineLimit={1}>{name}</Text>
                <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>
                  {`PID ${row.pid}`}{alias && alias !== name ? ` · ${alias}` : ""}
                </Text>
              </VStack>
              <Spacer />
              <VStack alignment="trailing" spacing={2}>
                <Text font="subheadline" monospacedDigit foregroundStyle={memoryFirst ? undefined : cpuColor(row.cpuPercent)}>
                  {memoryFirst ? memory : cpu}
                </Text>
                <Text font="caption" monospacedDigit foregroundStyle="secondaryLabel">{memoryFirst ? cpu : memory}</Text>
                {row.resident ? <Text font="caption2" foregroundStyle="secondaryLabel">{tr("常驻内存")}</Text> : null}
              </VStack>
              <Image systemName="chevron.right" font="caption" foregroundStyle="tertiaryLabel" accessibilityHidden />
            </HStack>
          </Button>
        )
      })}
      {!searching && rows.length > limit ? (
        <Button buttonStyle={actionStyle} title={expanded ? tr("收起") : tr("显示全部 {0} 项", rows.length)}
          action={() => setExpanded(value => !value)} />
      ) : null}
    </Section>
  ) : null

  // Keep the destination outside the changing row order, including when a process exits.
  return {
    section, searching,
    searchable: {
      value: query, onChanged: setQuery, placement: "navigationBarDrawerAlwaysDisplay" as const,
      prompt: tr("搜索应用名、进程名或 PID"),
    },
    destination: {
      isPresented: selected !== null,
      onChanged: (visible: boolean) => { if (!visible) setSelected(null) },
      content: selected ? <ProcessDetailPage key={selected.pid} session={session} target={selected} /> : <VStack />,
    },
  }
}
