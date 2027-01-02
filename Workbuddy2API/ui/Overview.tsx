import { authProblem } from "../local/auth"
import { BarChart, Button, Chart, Divider, Gauge, HStack, ScrollView, Spacer, Text, Toggle, VStack, useEffect, useState, Script } from "scripting"
import { currentLanguage, localizedAlert, localizeMessage, t } from "../local/localization"
import { useLanguage } from "./useLanguage"
import { accounts, checkinsDueForRefresh, modelLocks, records, todayCheckin, type Account } from "../local/store"
import { refreshBalance } from "../local/upstream"
import { checkin, refreshCheckinStatus } from "../local/checkin"
import { checkinLabel, rewardText } from "./checkinText"
import { gatewayState, serviceAddress, startGateway, stopExternalGateway, stopGateway, subscribeGateway } from "../local/gateway"
import { accent, alertError, barFill, glass, Hint, insetSurface, Metric, PageBackdrop, pageMargins, Panel, StatusDot, SymbolTile } from "./Shared"
import { foregroundInterval } from "./foregroundInterval"

const compact = (value: number) => new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value)

export function OverviewPage({ revision, onChanged }: { revision: number; onChanged: () => void }) {
  useLanguage()
  const [items, setItems] = useState<Account[]>(accounts)
  const [locks, setLocks] = useState(modelLocks)
  const [busy, setBusy] = useState<"balance" | "checkin" | null>(null)
  const [checking, setChecking] = useState(false)
  const [statusFailed, setStatusFailed] = useState<string[]>([])
  const [service, setService] = useState(gatewayState)
  const [serviceBusy, setServiceBusy] = useState(false)
  useEffect(() => subscribeGateway(() => setService(gatewayState())), [])
  useEffect(() => {
    let active = true
    const current = accounts()
    setItems(current)
    setStatusFailed([])
    const due = checkinsDueForRefresh(current)
    if (!due.length) { setChecking(false); return }
    setChecking(true)
    void Promise.allSettled(due.map(item => refreshCheckinStatus(item.uid))).then(results => {
      if (active) {
        setStatusFailed(due.filter((_, index) => results[index].status === "rejected").map(item => item.uid))
        setItems(accounts()); setChecking(false)
      }
    })
    return () => { active = false }
  }, [revision])
  useEffect(() => { setLocks(modelLocks()) }, [revision])
  useEffect(() => foregroundInterval(() => { setLocks(modelLocks()); setItems(accounts()) }, 15_000), [])
  const recent = records()
  const today = new Date().toDateString()
  const todayTokens = recent.filter(item => new Date(item.at).toDateString() === today).reduce((sum, item) => sum + item.tokens, 0)
  const servingItems = items.filter(item => item.enabled !== false)
  const available = servingItems.filter(item => !item.error && !authProblem(item)).length
  const disabled = items.length - servingItems.length
  const credits = items.reduce((sum, item) => sum + Math.max(0, item.credits ?? 0), 0)
  const successes = recent.filter(item => item.ok).length
  const cacheHit = recent.reduce((sum, item) => sum + (item.cacheHitTokens ?? 0), 0)
  const cacheTotal = recent.reduce((sum, item) => sum + (item.cacheHitTokens ?? 0) + (item.cacheMissTokens ?? 0), 0)
  const personal = items.filter(item => !item.enterpriseId)
  const pendingCheckins: Account[] = []
  let checked = 0, uncertain = 0
  for (const item of personal) {
    const status = statusFailed.includes(item.uid) ? "unknown" : todayCheckin(item)?.status ?? "unknown"
    if (status === "done") checked++
    if (status === "unknown") uncertain++
    if (status === "ready" || status === "unknown") pendingCheckins.push(item)
  }
  const skipped = personal.length - checked - pendingCheckins.length
  const checkinColor = personal.length && checked === personal.length ? "systemBlue"
    : !checking && busy !== "checkin" && !uncertain && pendingCheckins.length ? "systemGreen" : "systemRed"
  const checkinStatus = !personal.length ? t("暂无可签到账号") : checking ? t("正在确认签到…") : busy === "checkin" ? t("正在签到…")
    : checked === personal.length ? t("今日已签到")
    : uncertain ? t`${uncertain} 个状态待确认 · 轻点签到`
    : pendingCheckins.length ? t`今日 ${checked}/${checked + pendingCheckins.length} 已签 · 轻点签到`
    : checked ? t`已签 ${checked} · ${skipped} 个不可签` : t("暂无可签到账号")
  function showCheckins(list: Account[], failures = new Map<string, string>()) {
    const rows = list.filter(item => !item.enterpriseId).map(item => {
      const result = todayCheckin(item)
      const error = failures.get(item.uid)
      const status = error ? "unknown" : result?.status
      const detail = error || rewardText(result)
      return `${item.nickname || item.uid} · ${checkinLabel(status)}${detail ? "\n" + detail : ""}`
    })
    return localizedAlert({ title: t("签到结果"), message: rows.join("\n\n") })
  }
  const lockRows = [...new Map(locks.filter(lock => servingItems.some(item => item.uid === lock.uid)).map(lock => {
    const realm = servingItems.find(item => item.uid === lock.uid)?.site === "cn" ? "cn" : "global"
    return [`${realm}:${lock.model}`, { realm, model: lock.model }]
  })).values()].map(row => {
    const sameRealm = servingItems.filter(item => (item.site === "cn" ? "cn" : "global") === row.realm)
    const affected = locks.filter(lock => lock.model === row.model && sameRealm.some(item => item.uid === lock.uid)).sort((a, b) => a.until - b.until)
    return { ...row, total: sameRealm.length, locked: affected.length, until: affected[0].until, reason: affected[0].reason, estimated: affected[0].estimated }
  })
  const lastUpdated = Math.max(0, ...items.map(item => item.updatedAt ?? 0))
  const hour = 3_600_000
  const firstHour = Math.floor(Date.now() / hour) * hour - 23 * hour
  const hourlyTokens = Array<number>(24).fill(0)
  for (const item of recent) {
    const index = Math.floor((item.at - firstHour) / hour)
    if (index >= 0 && index < 24) hourlyTokens[index] += item.tokens
  }
  const trend = hourlyTokens.map((value, index) => ({ label: new Date(firstHour + index * hour), value, unit: "hour" as const, foregroundStyle: barFill, cornerRadius: 3 }))

  async function run(kind: "balance" | "checkin") {
    if (busy) return
    setBusy(kind)
    const failures = new Map<string, string>()
    for (const item of kind === "checkin" ? pendingCheckins : items) {
      try {
        if (kind === "balance") await refreshBalance(item.uid)
        else await checkin(item.uid)
      } catch (error) {
        failures.set(item.uid, localizeMessage(error instanceof Error ? error.message : String(error)))
      }
    }
    const updated = accounts()
    setItems(updated); onChanged(); setBusy(null)
    if (kind === "checkin") await showCheckins(updated, failures)
    else if (failures.size) await localizedAlert({ message: `${failures.size} 个账号操作失败，可在账号详情查看并重试` })
  }
  function tapCheckin() {
    if (busy || checking || !personal.length) return
    if (!pendingCheckins.length) {
      void showCheckins(personal)
      return
    }
    HapticFeedback.lightImpact()
    void run("checkin").catch(alertError)
  }
  async function toggleService(enabled: boolean) {
    if (serviceBusy) return
    setServiceBusy(true)
    try {
      if (enabled) await startGateway()
      else if (gatewayState().external) await stopExternalGateway()
      else await stopGateway()
    }
    catch (error) { await alertError(error) }
    finally {
      setService(gatewayState())
      if (Script.supportsMinimization()) Script.enableMinimize(gatewayState().running)
      setServiceBusy(false)
    }
  }
  async function copyServiceAddress() {
    try {
      await Pasteboard.setString(serviceAddress())
      await localizedAlert({ message: "已复制 HTTP API 地址" })
    } catch (error) { await alertError(error) }
  }
  return <ScrollView navigationTitle={t("概览")} navigationBarTitleDisplayMode="large" background={<PageBackdrop />} contentMargins={pageMargins}
    toolbar={{ topBarTrailing: <Button title={t("刷新")} systemImage="arrow.clockwise" disabled={!!busy} action={() => void run("balance").catch(alertError)} /> }}>
    <VStack alignment="leading" spacing={14} padding={{ horizontal: 16 }}>
      <Panel hero>
        <HStack spacing={12}>
          <VStack alignment="leading" spacing={4}>
            <Text font="title2" fontWeight="bold">HTTP API</Text>
            <HStack spacing={6}>
              <StatusDot color={service.running || service.external ? "systemGreen" : "systemGray"} />
              <Hint>{serviceBusy ? t("正在切换…") : service.running ? t("运行中") : service.external ? t("后台实例运行中") : t("已停止")}</Hint>
            </HStack>
          </VStack>
          <Spacer />
          <Toggle title={t("HTTP API 服务")} labelsHidden value={service.running || service.external} disabled={serviceBusy}
            onChanged={value => void toggleService(value)} toggleStyle="switch" tint={accent} />
        </HStack>
        <HStack spacing={8} padding={{ leading: 12, trailing: 6, vertical: 2 }}
          background={{ style: insetSurface, shape: { type: "rect", cornerRadius: 12 } }}>
          <Text font="subheadline" fontDesign="monospaced" lineLimit={1} truncationMode="middle"
            frame={{ maxWidth: "infinity", alignment: "leading" }}>{serviceAddress()}</Text>
          <Button title={t("复制服务地址")} systemImage="doc.on.doc" labelStyle="iconOnly"
            buttonStyle={glass ? "glass" : "bordered"} action={() => void copyServiceAddress()} />
        </HStack>
        {service.external && <Hint>{t("由 Agent 请求自动拉起；关闭开关会结束后台实例。")}</Hint>}
        <Divider />
        <Button buttonStyle="plain" action={tapCheckin}>
          <HStack spacing={14} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <Gauge value={available} max={Math.max(1, servingItems.length)} label={<Text>{t("账号池健康")}</Text>}
              currentValueLabel={<Text monospacedDigit>{`${available}/${servingItems.length}`}</Text>}
              gaugeStyle="accessoryCircularCapacity" tint={accent} scaleEffect={1.2} frame={{ width: 72, height: 72 }} />
            <VStack alignment="leading" spacing={5}>
              <Text font="headline">{items.length ? t("账号池健康") : t("等待添加账号")}</Text>
              <Hint>{t`${available} 个可用 · ${servingItems.length - available} 个需检查${disabled ? t` · ${disabled} 个已停用` : ""}`}</Hint>
              <HStack spacing={6}><StatusDot color={checkinColor} /><Hint>{checkinStatus}</Hint></HStack>
            </VStack>
          </HStack>
        </Button>
      </Panel>
      <Panel>
        <HStack alignment="top" spacing={12}>
          <Metric label={t("剩余积分")} value={compact(credits)} />
          <Divider frame={{ height: 40 }} />
          <Metric label={t("今日用量 · Token")} value={compact(todayTokens)} />
        </HStack>
        <Divider />
        <HStack alignment="top" spacing={12}>
          <Metric label={t("请求成功率")} value={recent.length ? `${Math.round(successes / recent.length * 100)}%` : "—"} />
          <Divider frame={{ height: 40 }} />
          <Metric label={t("缓存命中")} value={cacheTotal ? `${Math.round(cacheHit / cacheTotal * 100)}%` : "—"} />
        </HStack>
        {lastUpdated > 0 && <Hint>{t`余额更新于 ${new Date(lastUpdated).toLocaleString(currentLanguage())}`}</Hint>}
        {items.some(item => item.credits === -1) && <Hint>{t("不限量企业账号未计入积分合计。")}</Hint>}
      </Panel>
      <Panel>
        <VStack alignment="leading" spacing={3}>
          <Text font="headline">{t("每小时用量")}</Text>
          <Hint>{t("最近 24 小时 · 左右滑动查看")}</Hint>
        </VStack>
        {trend.some(item => item.value > 0) ? <Chart frame={{ height: 155 }} chartScrollableAxes="horizontal" chartXVisibleDomain={10 * 3600}
          chartScrollPositionX={trend[14].label} chartScrollTargetBehavior={{ matching: new DateComponents({ hour: 1 }) }}
          chartXAxis={{ values: { type: "strideDate", by: "hour", count: 2 }, valueLabel: { format: "time" } }}
          chartYAxis={{ values: { type: "automatic", desiredCount: 3 } }}><BarChart marks={trend} /></Chart> : <Hint>{t("暂无本机 Token 用量")}</Hint>}
      </Panel>
      <Panel>
        <HStack spacing={10}>
          <SymbolTile symbol="lock" />
          <VStack alignment="leading" spacing={3}>
            <Text font="headline">{t("模型锁池")}</Text>
            <Hint>{lockRows.length ? t`${lockRows.length} 个模型分组暂时受限` : t("当前无限流")}</Hint>
          </VStack>
        </HStack>
        {lockRows.map(row => <VStack key={`${row.realm}:${row.model}`} alignment="leading" spacing={5} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Divider />
          <Text font="subheadline" fontWeight="medium">{`${row.model} · ${row.realm === "cn" ? t("国内版") : t("国际版")}`}</Text>
          <Hint>{t`${row.total - row.locked}/${row.total} 个账号未锁 · ${row.estimated ? t("本机重试") : t("上游重置")} ${new Date(row.until).toLocaleString(currentLanguage())}`}</Hint>
          {!!row.reason && <Hint>{localizeMessage(row.reason)}</Hint>}
        </VStack>)}
      </Panel>
    </VStack>
  </ScrollView>
}
