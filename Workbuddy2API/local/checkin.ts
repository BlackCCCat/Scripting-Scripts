import { nonNegativeNumber as points } from "./creditDetails"
import { accounts, rememberCheckinStatus, todayCheckin, todayInChina, updateAccount, type Credential, type DailyCheckin } from "./store"
import { freshCredential, refreshBalance, requestCheckin, UpstreamError } from "./upstream"

type Status = DailyCheckin["status"]
const queries = new Map<string, Promise<DailyCheckin>>()
const claims = new Map<string, Promise<DailyCheckin>>()

function knownStatus(error: unknown): Status | undefined {
  if (!(error instanceof UpstreamError)) return
  if (error.code === 11140) return "restricted"
  if (error.code === 41000) return "inactive"
  if (error.code === 40901) return "unavailable"
  if (error.status === 403) return "denied"
  if (error.status === 404 || error.status === 405) return "unsupported"
}

async function probe(account: Credential): Promise<Pick<DailyCheckin, "status" | "credited">> {
  const data = await requestCheckin(account, "status")
  const done = data?.today_checked_in ?? data?.todayCheckedIn
  if (done === true) return { status: "done", credited: points(data.today_credit ?? data.todayCredit) }
  if (data?.active === false) return { status: "inactive" }
  if (done === false && (data?.active === true || account.site === "cn" && data.active == null)) return { status: "ready" }
  throw new Error("上游未返回今日签到状态")
}

function save(uid: string, result: DailyCheckin) {
  updateAccount(uid, { dailyCheckin: result })
  if (result.status !== "unknown") rememberCheckinStatus(uid)
  return result
}

function rewardAmount(data: any) {
  const credit = points(data?.credit)
  if (credit) return credit
  const daily = points(data?.daily_credit ?? data?.dailyCredit)
  const bonus = points(data?.bonus_credit ?? data?.bonusCredit)
  if (daily != null || bonus != null) return (daily ?? 0) + (bonus ?? 0)
  return credit ?? points(data?.credits) ?? points(data?.reward) ?? points(data?.amount)
}

async function perform(uid: string, claim: boolean): Promise<DailyCheckin> {
  const day = todayInChina()
  const account = await freshCredential(uid)
  if (account.enterpriseId) throw new Error("企业账号不支持个人签到")
  const item = accounts().find(value => value.uid === uid)
  const previous = item && todayCheckin(item)
  if (claim && previous?.status === "done") return previous
  try {
    // 国际版必须取得当前站点明确的开放及未领状态，不能仅靠本机缓存提交。
    if (!claim || account.site !== "cn") {
      const state = await probe(account)
      if (previous?.status === "done" && (state.status === "done" || previous.reward || account.site === "cn"))
        return save(uid, { ...previous, credited: state.credited ?? previous.credited })
      if (!claim || state.status !== "ready") return save(uid, { day, ...state })
    }
    const balance = () => refreshBalance(uid).then(item => item?.credits).catch(() => undefined)
    let before: number | undefined
    if (account.site !== "cn") {
      try { before = (await refreshBalance(uid)).credits }
      catch (error) {
        if (error instanceof UpstreamError && (error.code === 11140 || error.status === 403 || error.status === 401)) throw error
        // 余额暂时不可读不等于签到活动关闭。缺少基准时不推算到账金额。
      }
    }
    let receipt
    try {
      receipt = await requestCheckin(account, "claim")
      if (receipt?.success === false || (receipt?.today_checked_in ?? receipt?.todayCheckedIn) === false)
        throw new Error("签到未成功")
    } catch (error) {
      if (knownStatus(error)) throw error
      const duplicate = error instanceof UpstreamError && (account.site === "cn" || [400, 409].includes(error.status))
        && /已签|已领|already[\s_-]*(?:checked|claimed|received|signed)/i.test(error.message)
      // 提交时断网也可能已完成。只读回查，绝不自动重发领取请求。
      const confirmed = await probe(account).catch(() => undefined)
      if (!duplicate && confirmed?.status !== "done") throw error
      await balance()
      return save(uid, { day, status: "done", credited: confirmed?.credited })
    }
    const [confirmed, after] = await Promise.all([probe(account).catch(() => undefined), balance()])
    const amount = rewardAmount(receipt)
    const delayed = (receipt?.credit_delayed ?? receipt?.creditDelayed) === true
    const explicit = delayed || (amount ?? 0) > 0 || receipt?.success === true || receipt?.today_checked_in === true || receipt?.todayCheckedIn === true
    if (!explicit && confirmed?.status !== "done")
      throw new Error("上游未确认签到结果，请重新查询")
    return save(uid, { day, status: "done", credited: confirmed?.credited, reward: { amount, delayed, before, after } })
  } catch (error) {
    // 查询暂时失败时，保留同日已经确认的签到与回执。
    if (!claim && previous?.status === "done") throw error
    const status = knownStatus(error)
    const result = save(uid, { day, status: status ?? "unknown" })
    if (!status) throw error
    return result
  }
}

export function refreshCheckinStatus(uid: string): Promise<DailyCheckin> {
  const existing = claims.get(uid) ?? queries.get(uid)
  if (existing) return existing
  const pending = perform(uid, false).finally(() => queries.delete(uid))
  queries.set(uid, pending)
  return pending
}

export function checkin(uid: string): Promise<DailyCheckin> {
  const existing = claims.get(uid)
  if (existing) return existing
  const pending = (async () => {
    await queries.get(uid)?.catch(() => undefined)
    return perform(uid, true)
  })().finally(() => claims.delete(uid))
  claims.set(uid, pending)
  return pending
}
