import { currentLanguage, t } from "../local/localization"
import type { DailyCheckin } from "../local/store"

export function checkinLabel(status?: DailyCheckin["status"]) {
  switch (status) {
    case "ready": return t("待签到")
    case "done": return t("今日已签到")
    case "inactive": return t("签到活动未开启")
    case "restricted": return t("账号受限（11140）")
    case "denied": return t("签到请求被拒绝（403）")
    case "unsupported": return t("该站点未提供签到接口")
    case "unavailable": return t("签到奖励暂不可领取")
    default: return t("签到状态待确认")
  }
}

const format = (n: number) => n.toLocaleString(currentLanguage(), { maximumFractionDigits: 6 })

export function rewardText(result?: DailyCheckin, compact = false) {
  if (result?.status !== "done") return ""
  const { credited, reward } = result
  const amount = reward?.amount
  const parts: string[] = []
  if (credited != null && (credited > 0 || !reward?.delayed))
    parts.push(t`已到账 ${format(credited)} 积分`)
  if (amount != null && amount !== credited && (amount > 0 || credited == null && !reward?.delayed))
    parts.push(t`签到回执 ${format(amount)} 积分`)
  if (reward?.delayed && (!credited || amount != null && credited < amount)) parts.push(t("积分待入账"))
  else if (!parts.length) parts.push(t("签到积分未知"))
  else if (credited == null || amount != null && credited < amount) parts.push(t("到账未确认"))
  if (!compact && reward && credited == null) {
    const { before, after } = reward
    if (after == null) parts.push(t("余额回查失败"))
    else if (before != null) parts.push(Math.abs(after - before) < 1e-8 ? t("余额未变化") : t`余额 ${format(before)} → ${format(after)}`)
  }
  return parts.join(" · ")
}
