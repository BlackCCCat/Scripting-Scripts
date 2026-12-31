import { BarStackChart, Button, Chart, DisclosureGroup, Divider, DonutChart, HStack, Image, Label, NavigationLink, Picker, ScrollView, Spacer, Text, VStack, ZStack, useEffect, useRef, useState } from "scripting"
import { beijingDate, beijingDateTime, creditExpiryBreakdown, upcomingCredits, type CreditExpiry, type CreditPackage, type CreditSchedule, type CreditSnapshot } from "../local/creditDetails"
import { currentLanguage, t } from "../local/localization"
import { accounts, todayCheckin, type Account } from "../local/store"
import { refreshCheckinStatus } from "../local/checkin"
import { checkinLabel, rewardText } from "./checkinText"
import { readCreditDetails } from "../local/upstream"
import { accent, Busy, Failure, Hint, PageBackdrop, pageMargins, Panel, StatusDot } from "./Shared"
import { useLanguage } from "./useLanguage"

type Region = "cn" | "global"
type Upcoming = NonNullable<ReturnType<typeof upcomingCredits>>
const expiringColor = { light: "#A95411", dark: "#FFC47F" } as const
const unknownExpiryColor = "systemGray" as const
const chartTrack = { light: "#EBE7F3", dark: "#353142" } as const
const usedColor = "systemBlue" as const
const credit = (value: number) => value.toLocaleString(currentLanguage(), { maximumFractionDigits: 2 })
const creditText = (value?: number) => value == null ? "—" : credit(value)
const percent = (ratio: number) => ratio.toLocaleString(currentLanguage(), { style: "percent", maximumFractionDigits: 1 })
const name = (account: Account) => account.nickname || account.uid.slice(0, 8)

function CheckinSummary({ items }: { items: Account[] }) {
  const personal = items.filter(item => !item.enterpriseId)
  if (!personal.length) return null
  const signed = personal.map(todayCheckin).filter(item => item?.status === "done")
  const amounts = signed.flatMap(item => item?.credited == null ? [] : [item.credited])
  const total = amounts.reduce((sum, amount) => sum + amount, 0)
  return <HStack alignment="firstTextBaseline" spacing={8}>
    <Hint>{t`今日已签 ${signed.length}/${personal.length}`}</Hint>
    <Spacer minLength={0} />
    <Text font="subheadline" foregroundStyle={accent} monospacedDigit>
      {amounts.length ? t`已确认到账 ${credit(total)} 分` : t("已确认到账 —")}
    </Text>
  </HStack>
}

function CheckinLine({ account, compact = false }: { account: Account; compact?: boolean }) {
  if (account.enterpriseId) return null
  const result = todayCheckin(account)
  const detail = rewardText(result, compact)
  return <Hint>{detail ? `${checkinLabel(result?.status)} · ${detail}` : checkinLabel(result?.status)}</Hint>
}

function ExpiringLabel({ upcoming }: { upcoming?: Upcoming }) {
  if (!upcoming) return <Hint>{t("到期金额未知")}</Hint>
  const value = credit(upcoming.remaining)
  return <Text font="caption" monospacedDigit foregroundStyle={upcoming.remaining > 0 ? expiringColor : "secondaryLabel"}>
    {upcoming.complete ? t`7 天内到期 ${value} 分` : t`7 天内已知到期 ${value} 分`}
  </Text>
}

function CreditHero({ title, remaining, upcoming, caption, unlimited }: {
  title: string; remaining?: number; upcoming?: Upcoming; caption?: string; unlimited?: boolean
}) {
  return <Panel hero>
    <Hint>{title}</Hint>
    <Text font="largeTitle" fontWeight="bold" monospacedDigit lineLimit={1} minScaleFactor={0.65}>
      {unlimited ? t("不限量") : remaining == null ? t("余额未知") : t`${credit(remaining)} 分`}
    </Text>
    <Divider />
    <HStack alignment="firstTextBaseline" spacing={8}>
      <ExpiringLabel upcoming={upcoming} />
      <Spacer minLength={0} />
      {!!caption && <Hint>{caption}</Hint>}
    </HStack>
  </Panel>
}

function CreditDonut({ title, remaining, breakdown }: {
  title: string; remaining?: number; breakdown: ReturnType<typeof creditExpiryBreakdown>
}) {
  if (!remaining) return <Panel hero>
    <Hint>{title}</Hint>
    <Text font="title2" fontWeight="bold">{remaining === 0 ? t("0 分") : t("余额未知")}</Text>
  </Panel>
  const marks = [
    { category: breakdown.unknown > 0 ? t("7 天内已知到期") : t("7 天内到期"), value: breakdown.expiring, foregroundStyle: expiringColor },
    { category: t("其余余额"), value: breakdown.later, foregroundStyle: accent },
    { category: t("到期未确认"), value: breakdown.unknown, foregroundStyle: unknownExpiryColor },
  ].filter(item => item.value > 0)
  return <Panel hero>
    <ZStack frame={{ maxWidth: "infinity" }}>
      <Chart frame={{ width: 180, height: 180 }} chartLegend="hidden" accessibilityHidden allowsHitTesting={false}>
        <DonutChart marks={marks.map(item => ({
          ...item, innerRadius: { type: "ratio", value: 0.74 }, angularInset: marks.length > 1 ? 1 : 0, cornerRadius: 4,
        }))} />
      </Chart>
      <VStack spacing={4} frame={{ width: 120 }}>
        <Hint>{title}</Hint>
        <Text font="title2" fontWeight="bold" monospacedDigit lineLimit={1} minScaleFactor={0.6}>
          {t`${credit(remaining)} 分`}
        </Text>
      </VStack>
    </ZStack>
    <Divider />
    {marks.map(item => <HStack key={item.category} spacing={7}>
      <StatusDot color={item.foregroundStyle} />
      <Text font="subheadline">{item.category}</Text>
      <Spacer minLength={0} />
      <Text font="subheadline" monospacedDigit>{t`${credit(item.value)} 分`}</Text>
      <Hint>{percent(item.value / remaining)}</Hint>
    </HStack>)}
  </Panel>
}

function AccountCreditBar({ uid, balance, upcoming, scale }: {
  uid: string; balance: number; upcoming?: Upcoming; scale: number
}) {
  const breakdown = creditExpiryBreakdown([{ balance, upcoming }])
  const marks = [
    { category: "expiring", value: breakdown.expiring, foregroundStyle: expiringColor },
    { category: "later", value: breakdown.later, foregroundStyle: accent },
    { category: "unknown", value: breakdown.unknown, foregroundStyle: unknownExpiryColor },
    { category: "track", value: scale - balance, foregroundStyle: chartTrack },
  ].filter(mark => mark.value > 0)
  return <Chart frame={{ height: 12, maxWidth: "infinity" }} chartXAxis="hidden" chartYAxis="hidden" chartLegend="hidden"
    chartXScale={{ domain: { from: 0, to: scale }, type: "linear" }} accessibilityHidden allowsHitTesting={false}>
    <BarStackChart labelOnYAxis marks={marks.map(mark => ({ ...mark, label: uid, height: { type: "fixed", value: 7 } }))} />
  </Chart>
}

function PackageUsage({ packages }: { packages: CreditPackage[] }) {
  return <Panel>
    <Label title={t("套餐用量")} systemImage="shippingbox" font="headline" />
    {!packages.length && <Hint>{t("暂无积分套餐")}</Hint>}
    {packages.map(({ name: packageName, total, used, remaining }, index) => {
      const title = packageName || (index === 0 ? t("主套餐") : t`加量包 ${index}`)
      const canChart = total != null && total > 0 && remaining != null && used != null
        && Math.abs(remaining + used - total) < 0.005
      const marks = [
        { category: "remaining", label: title, value: remaining ?? 0, foregroundStyle: accent },
        { category: "used", label: title, value: used ?? 0, foregroundStyle: usedColor },
      ].filter(mark => mark.value > 0)
      return <VStack key={index} alignment="leading" spacing={6}>
        {index > 0 && <Divider />}
        <HStack alignment="firstTextBaseline" spacing={8}>
          <Text font="subheadline" fontWeight="semibold" lineLimit={2}>{title}</Text>
          <Spacer minLength={0} />
          <Hint>{t`总额：${creditText(total)}`}</Hint>
        </HStack>
        {canChart && <Chart frame={{ height: 14, maxWidth: "infinity" }} chartXAxis="hidden" chartYAxis="hidden" chartLegend="hidden"
          chartXScale={{ domain: { from: 0, to: total }, type: "linear" }} accessibilityHidden allowsHitTesting={false}>
          <BarStackChart labelOnYAxis marks={marks.map(mark => ({ ...mark, height: { type: "fixed", value: 9 } }))} />
        </Chart>}
        <HStack spacing={8}>
          <StatusDot color={accent} />
          <Hint>{t`剩余 ${creditText(remaining)}`}</Hint>
          <Spacer minLength={0} />
          <StatusDot color={usedColor} />
          <Hint>{t`已用 ${creditText(used)}`}</Hint>
        </HStack>
      </VStack>
    })}
  </Panel>
}

function ExpiryTimeline({ schedule, now }: { schedule: CreditSchedule; now: number }) {
  const year = beijingDate(now).slice(0, 4)
  const days = new Map<string, { day: string; kind: CreditExpiry["kind"]; amount: number; batches: CreditExpiry[] }>()
  for (const batch of schedule.batches) {
    if (batch.at <= now) continue
    const day = beijingDate(batch.at)
    const key = `${day}:${batch.kind}`
    const group = days.get(key) ?? { day, kind: batch.kind, amount: 0, batches: [] }
    group.amount += batch.remaining
    group.batches.push(batch)
    days.set(key, group)
  }
  return <Panel>
    <HStack spacing={8}>
      <Label title={t("到期日程")} systemImage="calendar" font="headline" />
      <Spacer minLength={0} />
      <Hint>{t("北京时间")}</Hint>
    </HStack>
    {!schedule.complete && <Hint>{t("部分批次的到期信息未能读取")}</Hint>}
    {days.size === 0 && schedule.complete && <Hint>{t("暂无已知的待到期批次")}</Hint>}
    {[...days].map(([key, group]) => <DisclosureGroup key={key} label={<HStack alignment="firstTextBaseline" spacing={7}>
      <StatusDot color={expiringColor} />
      <Text font="subheadline" monospacedDigit>{group.day.startsWith(year) ? group.day.slice(5) : group.day}</Text>
      <Hint>{group.kind === "reset" ? t("月包清零") : t("积分到期")}</Hint>
      <Spacer minLength={0} />
      <Text font="subheadline" monospacedDigit>{credit(group.amount)}</Text>
    </HStack>}>
      {group.batches.map(batch => <HStack key={batch.at} spacing={8} padding={{ leading: 12, vertical: 3 }}>
        <Hint>{beijingDateTime(batch.at).slice(11)}</Hint>
        <Spacer />
        <Hint>{t`${credit(batch.remaining)} 分`}</Hint>
      </HStack>)}
    </DisclosureGroup>)}
  </Panel>
}

function CreditDetail({ account, initial, fetchSnapshot }: {
  account: Account; initial?: CreditSnapshot; fetchSnapshot(account: Account, manual: boolean): Promise<CreditSnapshot>
}) {
  useLanguage()
  const [snapshot, setSnapshot] = useState(initial)
  const [loading, setLoading] = useState(false)
  async function refresh() {
    setLoading(true)
    try { setSnapshot(await fetchSnapshot(account, true)) }
    finally { setLoading(false) }
  }
  const now = Date.now()
  const upcoming = upcomingCredits(snapshot?.schedule, now)
  return <ScrollView navigationTitle={name(account)} navigationBarTitleDisplayMode="large" background={<PageBackdrop />} contentMargins={pageMargins}
    onAppear={() => { if (!snapshot && !loading) void refresh() }}
    toolbar={{ topBarTrailing: <Button title={t("刷新")} systemImage="arrow.clockwise" disabled={loading} action={() => void refresh()} /> }}>
    <VStack alignment="leading" spacing={14} padding={{ horizontal: 16, bottom: 12 }}>
      <CreditHero title={t("剩余积分")} remaining={snapshot?.remaining} unlimited={snapshot?.unlimited} upcoming={upcoming}
        caption={upcoming ? upcoming.complete ? t`${upcoming.count} 批` : t`已知 ${upcoming.count} 批` : undefined} />
      {!account.enterpriseId && <Panel>
        <Text font="headline">{t("今日签到")}</Text>
        <CheckinLine account={accounts().find(item => item.uid === account.uid) ?? account} />
      </Panel>}
      {loading && <Busy text={t("正在读取积分…")} />}
      {!!snapshot?.balanceError && <Panel>
        {snapshot.restricted && <Hint>{t("账号受限 · 余额未知")}</Hint>}
        <Failure error={snapshot.balanceError} />
      </Panel>}
      {snapshot?.packages && <PackageUsage packages={snapshot.packages} />}
      {snapshot?.schedule && <ExpiryTimeline schedule={snapshot.schedule} now={now} />}
      {!!snapshot?.expiryError && <Panel><Hint>{t("到期明细读取失败")}</Hint><Failure error={snapshot.expiryError} /></Panel>}
      {snapshot && <Hint>{t`查询时间 ${beijingDateTime(snapshot.updatedAt).slice(5, 16)} · 北京时间`}</Hint>}
    </VStack>
  </ScrollView>
}

export function CreditsPage({ revision, onChanged }: { revision: number; onChanged: () => void }) {
  useLanguage()
  const [region, setRegion] = useState<Region>("cn")
  const [visible, setVisible] = useState(false)
  const [snapshots, setSnapshots] = useState(() => new Map<string, CreditSnapshot>())
  const [loading, setLoading] = useState(() => new Set<string>())
  const pending = useRef(new Map<string, Promise<CreditSnapshot>>())
  const items = accounts().filter(account => region === "cn" ? account.site === "cn" : account.site !== "cn")
  const accountKey = items.map(account => account.uid).join(":")

  function fetchSnapshot(account: Account, manual = false): Promise<CreditSnapshot> {
    const { uid } = account
    const existing = pending.current.get(uid)
    if (existing) return existing
    setLoading(previous => new Set(previous).add(uid))
    const previous = todayCheckin(account)
    const needsStatus = !account.enterpriseId && (manual || !previous || previous.status === "ready"
      || previous.status === "unknown" || previous.status === "done" && (previous.credited == null || previous.reward?.delayed && !previous.credited))
    const status = needsStatus ? refreshCheckinStatus(uid).catch(() => undefined) : undefined
    const request = Promise.all([readCreditDetails(uid), status]).then(([snapshot, result]) => {
      setSnapshots(previous => new Map(previous).set(uid, snapshot))
      if (result && (result.status !== previous?.status || result.credited !== previous?.credited)) onChanged()
      return snapshot
    }).finally(() => {
      pending.current.delete(uid)
      setLoading(previous => { const next = new Set(previous); next.delete(uid); return next })
    })
    pending.current.set(uid, request)
    return request
  }

  useEffect(() => {
    if (visible) for (const account of items) {
      if (Date.now() - (snapshots.get(account.uid)?.updatedAt ?? 0) >= 60_000) void fetchSnapshot(account)
    }
  }, [visible, region, accountKey, revision])

  const now = Date.now()
  const rows = items.map(account => {
    const snapshot = snapshots.get(account.uid)
    return { account, snapshot, upcoming: upcomingCredits(snapshot?.schedule, now) }
  })
  const balances = rows.flatMap(({ snapshot }) => snapshot?.remaining == null ? [] : [snapshot.remaining])
  const remaining = balances.length ? balances.reduce((sum, value) => sum + value, 0) : undefined
  const breakdown = creditExpiryBreakdown(rows.map(({ snapshot, upcoming }) => ({ balance: snapshot?.remaining, upcoming })))
  const peak = Math.max(0, ...balances)
  const step = 10 ** Math.floor(Math.log10(peak || 1))
  const scale = Math.ceil(peak / step) * step
  const legend = [
    { title: t("7 天内到期"), color: expiringColor, visible: breakdown.expiring > 0 },
    { title: t("其余余额"), color: accent, visible: breakdown.later > 0 },
    { title: t("到期未确认"), color: unknownExpiryColor, visible: breakdown.unknown > 0 },
    { title: t("刻度底轨（不计入余额）"), color: chartTrack, visible: balances.some(balance => balance < scale) },
  ].filter(item => item.visible)
  const busy = rows.some(({ account }) => loading.has(account.uid))
  const checkedAt = Math.max(0, ...rows.map(({ snapshot }) => snapshot?.updatedAt ?? 0))
  return <ScrollView navigationTitle={t("积分")} navigationBarTitleDisplayMode="large" background={<PageBackdrop />} contentMargins={pageMargins}
    onAppear={() => setVisible(true)} onDisappear={() => setVisible(false)}
    toolbar={{ topBarTrailing: <Button title={t("刷新")} systemImage="arrow.clockwise" disabled={busy || !items.length}
      action={() => { for (const account of items) void fetchSnapshot(account, true) }} /> }}>
    <VStack alignment="leading" spacing={14} padding={{ horizontal: 16, bottom: 12 }}>
      <Picker title={t("区域")} pickerStyle="segmented" value={region} onChanged={(value: string) => {
        if (value === "cn" || value === "global") setRegion(value)
      }}>
        <Text tag="cn">{t("国内版")}</Text>
        <Text tag="global">{t("国际版")}</Text>
      </Picker>
      {!items.length && <Panel><Hint>{t("当前地区暂无账号")}</Hint></Panel>}
      {!!items.length && <>
        <CreditDonut title={balances.length === items.length ? t("剩余积分合计") : t("已知剩余积分")} remaining={remaining}
          breakdown={breakdown} />
        {busy && <Busy text={t("正在读取积分…")} />}
        <Panel>
          <HStack spacing={8}><Text font="headline">{t("各账号积分")}</Text><Spacer /><Hint>{t`${items.length} 个账号`}</Hint></HStack>
          <CheckinSummary items={items} />
          {peak > 0 && <VStack alignment="leading" spacing={5}>
            {legend.map(item => <HStack key={item.title} spacing={6}>
              <StatusDot color={item.color} /><Hint>{item.title}</Hint>
            </HStack>)}
          </VStack>}
          {rows.map(({ account, snapshot, upcoming }, index) => <VStack key={account.uid} alignment="leading" spacing={8}>
            {index > 0 && <Divider />}
            <NavigationLink buttonStyle="plain" destination={<CreditDetail account={account} initial={snapshot} fetchSnapshot={fetchSnapshot} />}>
              <VStack alignment="leading" spacing={5} frame={{ maxWidth: "infinity", alignment: "leading", minHeight: 44 }}>
                <HStack alignment="firstTextBaseline" spacing={7}>
                  <Text font="subheadline" fontWeight="semibold" lineLimit={1}>{name(account)}</Text>
                  <Spacer minLength={0} />
                  <Text font="subheadline" monospacedDigit>
                    {snapshot?.unlimited ? t("不限量") : snapshot?.remaining == null ? "—" : t`${credit(snapshot.remaining)} 分`}
                  </Text>
                  <Image foregroundStyle="secondaryLabel" systemName="chevron.right" font="caption" accessibilityHidden />
                </HStack>
                {!!snapshot?.balanceError && <Hint>{snapshot.restricted ? t("账号受限 · 余额未知") : t("余额读取失败")}</Hint>}
                <CheckinLine account={account} compact />
                {snapshot && !snapshot.unlimited && <ExpiringLabel upcoming={upcoming} />}
                {snapshot?.remaining != null && peak > 0 && <AccountCreditBar uid={account.uid}
                  balance={snapshot.remaining} upcoming={upcoming} scale={scale} />}
              </VStack>
            </NavigationLink>
          </VStack>)}
          {peak > 0 && <HStack><Hint>0</Hint><Spacer /><Hint>{credit(scale / 2)}</Hint><Spacer /><Hint>{t`${credit(scale)} 分`}</Hint></HStack>}
        </Panel>
        {checkedAt > 0 && <Hint>{t`查询时间 ${beijingDateTime(checkedAt).slice(5, 16)} · 北京时间`}</Hint>}
      </>}
    </VStack>
  </ScrollView>
}
