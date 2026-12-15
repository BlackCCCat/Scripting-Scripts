import { Button, HStack, Image, List, Picker, Script, Section, Spacer, Text, Toggle, VStack, useEffect, useState } from "scripting"
import { localizedAlert, t } from "../local/localization"
import { priceLabel, type Price } from "../local/modelPricing"
import { accounts, hiddenModelIds, modelCatalog, modelCatalogNeedsRefresh, modelRows, setModelHidden } from "../local/store"
import { refreshModelCatalog } from "../local/upstream"
import { foregroundInterval } from "./foregroundInterval"
import { accent, alertError, Busy, Failure, Hint, insetSurface } from "./Shared"
import { useLanguage } from "./useLanguage"

function clock(minutes: number) {
  return [Math.floor(minutes / 60), minutes % 60].map(n => String(n).padStart(2, "0")).join(":")
}

function PriceBadge({ price, name }: { price: Price; name: string }) {
  const promo = price.promotion
  const color: typeof accent = price.limited ? { light: "#984700", dark: "#FFBD72" }
    : price.rate === 0 ? { light: "#137047", dark: "#78DEA7" } : accent
  const badge = <HStack spacing={4} padding={{ horizontal: 8, vertical: 4 }}
    background={{ shape: "capsule", style: insetSurface }} foregroundStyle={color}
    fixedSize={{ horizontal: true, vertical: false }}>
    <Text font="caption" fontWeight="semibold" monospacedDigit>{priceLabel(price)}</Text>
    {!!promo && <Image systemName="info.circle" font="caption2" />}
  </HStack>
  if (!promo) return badge
  function details() {
    if (!promo) return
    const lines = [promo.label, t`当前：${priceLabel(price)}`]
    if (price.base != null && price.base !== price.rate) lines.push(t`原倍率：×${price.base}`)
    if (promo.daily) lines.push(t("北京时间") + " " + promo.daily.map(w => clock(w.start) + "–" + clock(w.end)).join(" / "))
    if (promo.until != null) {
      const until = new Date(promo.until + 8 * 3_600_000).toISOString().slice(0, 16).replace("T", " ")
      lines.push(t`截止：${until}（北京时间）`)
    }
    if (promo.note) lines.push(promo.note)
    void localizedAlert({ title: name, message: lines.filter(Boolean).join("\n") })
  }
  return <Button buttonStyle="borderless" action={details}>{badge}</Button>
}

export function ModelsPage() {
  useLanguage()
  const [entries, setEntries] = useState(modelCatalog)
  const [hidden, setHidden] = useState(hiddenModelIds)
  const [mode, setMode] = useState("first")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [, refreshClock] = useState(0)
  async function refresh() {
    if (busy) return
    setBusy(true); setError("")
    try { setEntries(await refreshModelCatalog()); setHidden(hiddenModelIds()) }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }
  useEffect(() => { if (modelCatalogNeedsRefresh()) void refresh() }, [])
  useEffect(() => {
    if (!entries.some(entry => Object.values(entry.offers ?? {}).some(offer => offer.promotions?.length))) return
    const tick = () => refreshClock(n => n + 1)
    const stop = foregroundInterval(tick, 30_000)
    const off = Script.onResume(tick)
    return () => { stop(); off() }
  }, [entries])
  function flip(id: string, visible: boolean) {
    try { setModelHidden(id, !visible); setHidden(hiddenModelIds()) }
    catch (error) { void alertError(error) }
  }
  const rows = modelRows(entries)
  const pool = accounts()
  const groups = [{ realm: "cn", title: "Workbuddy" }, { realm: "global", title: "Workbuddy AI" }]
  return <List navigationTitle={t("模型列表")} toolbar={{ topBarTrailing: <Button title={t("刷新")} systemImage="arrow.clockwise" disabled={busy} action={() => void refresh()} /> }}>
    <Picker title={t("模型显示")} pickerStyle="segmented" value={mode} onChanged={setMode}>
      <Text tag="first">{t("免费优先")}</Text>
      <Text tag="rate">{t("倍率升序")}</Text>
      <Text tag="free">{t("仅看免费")}</Text>
    </Picker>
    {(busy || !!error) && <Section>{busy && <Busy text={t("正在从上游获取模型…")} />}{!!error && <Failure error={error} retry={() => void refresh()} />}</Section>}
    {groups.map(group => {
      const hasAccount = pool.some(item => (item.site === "cn" ? "cn" : "global") === group.realm)
      const list = rows.filter(row => hasAccount && row.entry.realm === group.realm && (mode !== "free" || row.price?.rate === 0))
      list.sort((a, b) => mode === "rate" ? (a.price?.rate ?? Infinity) - (b.price?.rate ?? Infinity)
        : Number(b.price?.rate === 0) - Number(a.price?.rate === 0))
      const enabled = list.filter(row => !hidden.includes(row.id)).length
      return <Section key={group.realm} title={t`${group.title}（已启用 ${enabled} / ${list.length}）`}>
        {!hasAccount && <Hint>{group.realm === "cn" ? t("添加国内账号后获取模型") : t("添加国际或旧国际账号后获取模型")}</Hint>}
        {hasAccount && !busy && !list.length && <Hint>{mode === "free" ? t("暂无已确认的免费模型") : t("暂无模型，点右上角刷新重试。")}</Hint>}
        {list.map(({ id, entry, price }) => <HStack key={id} spacing={10}>
          <VStack alignment="leading" spacing={3}>
            <Text>{entry.name}</Text>
            {entry.name !== entry.id && <Hint>{entry.id}</Hint>}
          </VStack>
          <Spacer />
          {!!price && <PriceBadge name={entry.name} price={price} />}
          <Toggle title={entry.name} labelsHidden value={!hidden.includes(id)} tint={accent} onChanged={value => flip(id, value)} />
        </HStack>)}
      </Section>
    })}
    <Section><Hint>{t("开关只影响 /v1/models 展示，不代表账号一定有该模型的使用权限。")}</Hint></Section>
  </List>
}
