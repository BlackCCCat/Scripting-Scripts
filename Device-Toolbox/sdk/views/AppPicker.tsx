import { useAppRows } from "../../pages/useAppRows"
import {
  Button, HStack, Image, List, NavigationStack, ProgressView, Section, Text, VStack,
  useEffect, useMemo, useState,
} from "scripting"
import type { DeviceSession } from "rsd-sdk"
import { describeError } from "../../core/debug"
import { tr } from "../../core/i18n"
import { pageSurface, toolbarIcon } from "../../pages/appearance"
import { type DetailedAppEntry, lookupApps } from "../remote/installer"
import { AppRowIcon, useAppIcons } from "./AppRowIcon"
import { PrimaryButton, SecondaryButton } from "./design"

type Props = {
  session: DeviceSession
  selectedId?: string
  onPick: (id: string) => void
  isBusy?: boolean
  isDisabled?: boolean
  primary?: boolean
}

function AppPickerSheet({ session, selectedId, onPick, onClose }: Props & { onClose: () => void }) {
  const [query, setQuery] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [apps, setApps] = useState<DetailedAppEntry[] | null>(null)
  const [error, setError] = useState("")
  const icons = useAppIcons(session)

  useEffect(() => {
    let cancelled = false
    setError("")
    setApps(null)
    void lookupApps(session, "Any").then(rows => {
      if (!cancelled) setApps(rows)
    }).catch(reason => {
      if (!cancelled) setError(describeError(reason))
    })
    return () => { cancelled = true }
  }, [session, attempt])

  const id = query.trim()
  const results = useMemo(() => {
    const term = id.toLowerCase()
    return term ? apps?.filter(app => app.name.toLowerCase().includes(term) ||
      app.bundleId.toLowerCase().includes(term)) : apps
  }, [apps, id])

  const list = useAppRows(results ?? [], id)

  return (
    <List {...pageSurface()} listStyle="insetGroup"
      navigationTitle={tr("选择应用")} navigationBarTitleDisplayMode="inline"
      searchable={{ value: query, onChanged: setQuery, prompt: tr("搜索名称或 Bundle ID") }}
      toolbar={{ cancellationAction: <Button {...toolbarIcon(tr("关闭"), "xmark")} action={onClose} /> }}
    >
      {error ? (
        <Section>
          <Text foregroundStyle="secondaryLabel">{error}</Text>
          <Button title={tr("重试")} action={() => setAttempt(n => n + 1)} />
        </Section>
      ) : !results ? (
        <HStack><ProgressView /><Text>{tr("正在读取应用列表…")}</Text></HStack>
      ) : results.length ? (
        <Section header={<Text>{tr("共 {0} 个应用", results.length)}</Text>}>
          {list.rows.map((app, index) => (
            <Button key={app.bundleId} onAppear={list.onAppear(index)} buttonStyle="plain" action={() => onPick(app.bundleId)}>
              <HStack spacing={12} frame={{ minHeight: 48 }} contentShape="rect">
                <AppRowIcon icons={icons} id={app.bundleId} />
                <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  <Text lineLimit={1}>{app.name}</Text>
                  <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1} truncationMode="middle">{app.bundleId}</Text>
                </VStack>
                {app.bundleId === selectedId ? <Image systemName="checkmark" foregroundStyle="systemBlue" /> : null}
              </HStack>
            </Button>
          ))}
        </Section>
      ) : <Text foregroundStyle="secondaryLabel">{tr("未找到匹配的应用")}</Text>}
      {/^[\w-]+(?:\.[\w-]+)+$/.test(id) && !results?.some(row => row.bundleId.toLowerCase() === id.toLowerCase())
        ? <Button title={tr("使用 Bundle ID {0}", id)} action={() => onPick(id)} /> : null}
    </List>
  )
}

export function AppPickerButton({ primary, isBusy, isDisabled, ...props }: Props) {
  const [open, setOpen] = useState(false)
  const Action = primary ? PrimaryButton : SecondaryButton
  return (
    <VStack spacing={0} sheet={{
      isPresented: open,
      onChanged: setOpen,
      content: open ? (
        <NavigationStack>
          <AppPickerSheet {...props} onClose={() => setOpen(false)}
            onPick={id => { setOpen(false); props.onPick(id) }} />
        </NavigationStack>
      ) : <VStack />,
    }}>
      <Action title={tr("从应用列表选取")} systemImage="square.grid.2x2"
        isBusy={isBusy} isDisabled={isDisabled} action={() => setOpen(true)} />
    </VStack>
  )
}
