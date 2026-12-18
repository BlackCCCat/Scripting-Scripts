import { useAppRows } from "../../pages/useAppRows"
import { Button, Divider, HStack, Image, LazyVStack, ScrollView, Text, VStack, useEffect, useState } from "scripting"
import type { DeviceSession } from "rsd-sdk"
import { tr } from "../../core/i18n"
import { AppRowIcon, useAppIcons } from "./AppRowIcon"
import { readHouseArrestQuickApps, type HouseArrestQuickApp } from "../remote/apps"
import { BentoCard, InputFieldSlot } from "./design"

interface Props {
  session: DeviceSession
  selectedId?: string
  onSelect: (app: HouseArrestQuickApp) => void
}

export function ContainerApps({ session, selectedId, onSelect }: Props) {
  const [apps, setApps] = useState<HouseArrestQuickApp[]>([])
  const icons = useAppIcons(session)
  const [query, setQuery] = useState("")

  useEffect(() => {
    let cancelled = false
    void readHouseArrestQuickApps(session).then(rows => {
      if (!cancelled) setApps(rows)
    }).catch(() => {}) // Manual entry remains available.
    return () => { cancelled = true }
  }, [session])

  const term = query.trim().toLowerCase()
  const matches = term ? apps.filter(app => app.bundleId.toLowerCase().includes(term) ||
    app.name.toLowerCase().includes(term)) : apps
  const appList = useAppRows(matches, term)
  if (!apps.length) return null
  const list = (
    <LazyVStack spacing={0}>
      {appList.rows.map((app, index) => (
        <VStack key={app.bundleId} onAppear={appList.onAppear(index)} spacing={0}>
          {index ? <Divider padding={{ leading: 50 }} /> : null}
          <Button buttonStyle="plain" action={() => onSelect(app)}>
            <HStack spacing={12} frame={{ minHeight: 58 }} contentShape="rect">
              <AppRowIcon icons={icons} id={app.bundleId} />
              <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                <Text font="body" lineLimit={1}>{app.name}</Text>
                <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>{app.bundleId}</Text>
              </VStack>
              {selectedId === app.bundleId
                ? <Image systemName="checkmark" foregroundStyle="systemBlue" />
                : <Image systemName="chevron.right" font="caption" foregroundStyle="tertiaryLabel" />}
            </HStack>
          </Button>
        </VStack>
      ))}
      {!matches.length ? <Text foregroundStyle="secondaryLabel">{tr("未找到匹配的应用")}</Text> : null}
    </LazyVStack>
  )
  return (
    <BentoCard contentPadding={14} spacing={0}>
      <Text font="headline" frame={{ minHeight: 32 }}>{tr("应用列表")}</Text>
      {apps.length > 5 ? <InputFieldSlot label={tr("搜索名称或 Bundle ID")} value={query} onChanged={setQuery} /> : null}
      {apps.length > 5 ? (
        <ScrollView axes="vertical" frame={{ height: 270 }}>{list}</ScrollView>
      ) : list}
    </BentoCard>
  )
}
