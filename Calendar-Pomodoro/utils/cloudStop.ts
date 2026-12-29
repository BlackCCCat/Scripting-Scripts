import type { Task } from "../types"
import type { TimerSession } from "./session"
import { saveCompletedSession, type SaveCheckpoints } from "./activityControl"

export const CONFIG = "pomodoro.cloud.config"
export type Binding = { storeId: string; name: string; account: string; id: string }
export const cloudBinding = () => Storage.get<Binding>(CONFIG)
export const stillConnected = (binding: Binding) => cloudBinding()?.id === binding.id

export async function checkPrivate(store: CloudSharedData, account: string) {
  const [current, share] = await Promise.all([store.currentUserRecordId(), store.shareInfo()])
  if (!current || current !== account || share) throw Error("请使用本人未共享的 iCloud 数据源")
}

export const receiptKey = (owner: string, runId: string) => "pomodoro.v1.finish." + owner + "." + runId
export const NOTE = "pomodoro.v1.note."
export const noteKey = (owner: string, runId: string) => NOTE + owner + "." + runId
export function personalEntry(entry: CloudSharedData.EntryMetadata, binding: Binding) {
  const author = entry.lastModifiedUserRecordId
  return !author || author === binding.account || author === "__defaultOwner__"
}
type Receipt = { writer: string; at: number; done: boolean; ends?: Record<number, number> }
type Delivery = { key: string; claim: string; receipt: Receipt }
const outboxKey = (binding: Binding) => "pomodoro.cloud.receipts." + binding.id
const outbox = (binding: Binding) => Storage.get<Delivery[]>(outboxKey(binding)) ?? []
const fenceKey = (key: string) => key + ".writer"
export async function writingCalendar(store: CloudSharedData, key: string) {
  const fence = await store.get(fenceKey(key))
  return !!(fence?.value?.claim && (await store.get(fence.value.claim))?.value?.writing)
}

// 日历保存和 CloudKit 回执不是同一事务。断网时只补发回执，不重放 EventKit 写入。
async function deliver(store: CloudSharedData, binding: Binding, item: Delivery) {
  if (!stillConnected(binding)) throw Error("同步设置已变更")
  const existing = await store.get(item.key)
  if (!existing?.value?.done) await store.put(item.key, item.receipt)
  if (item.receipt.done) await store.remove(fenceKey(item.key))
  await store.remove(item.claim)
  Storage.set(outboxKey(binding), outbox(binding).filter(entry => entry.claim !== item.claim))
}

export async function flushReceipts(store: CloudSharedData, binding: Binding) {
  const items = outbox(binding)
  if (!items.length) return
  await checkPrivate(store, binding.account)
  for (const item of items) await deliver(store, binding, item)
}

export function hasPendingReceipts(binding: Binding) {
  return outbox(binding).length > 0
}

type SaveInput = { task: Task; session: TimerSession; note: string; now: number; checkpoints?: SaveCheckpoints }
const alreadySaved = { savedCount: 0, savedDurationMs: 0, alreadySaved: true }

// 每次申请使用独立 key，避免两个设备覆盖同一把锁。先选申请者，再复核写入者。
// 如果脚本在日历写入中被杀，不能仅凭超时推断它没写入，其他设备不得自动接管。
async function claimWriter(store: CloudSharedData, key: string, prefix: string, claim: string, writer: string) {
  await store.put(claim, { writer, writing: false })
  const [entries, busy] = await Promise.all([store.entries(), writingCalendar(store, key)])
  const applicants = entries.filter(entry => entry.key.startsWith(prefix) &&
    (entry.key === claim || entry.value?.writing || !entry.createdAt || Date.now() - entry.createdAt.getTime() < 120000))
  applicants.sort((a, b) => (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) || a.key.localeCompare(b.key))
  if (busy || applicants[0]?.key !== claim || applicants.some(entry => entry.value?.writing)) {
    throw Error("其他设备正在保存本次计时，请等待同步，不要重复停止。")
  }
  // 两次列表读取之间可能又有设备提出申请。记录本轮已看到的竞争者，让先到者优先。
  await store.put(claim, { writer, writing: true, seen: applicants.map(entry => entry.key) })
  const writers = (await store.entries()).filter(entry => entry.key.startsWith(prefix) && entry.value?.writing)
  const winner = writers.find(entry => writers.every(other => entry === other ||
    other.value.seen?.includes(entry.key) && !entry.value.seen?.includes(other.key)))
  if (winner?.key !== claim) throw Error("无法确认唯一保存设备，请同步后重试。")
  // 列表可能尚未反映最新变更；每次写日历前还要按固定 key 直接核验写入者。
  await store.put(fenceKey(key), { claim })
}

export async function saveSharedTimer(store: CloudSharedData, binding: Binding, owner: string, runId: string,
  prepare: () => Promise<SaveInput>) {
  await checkPrivate(store, binding.account)
  await flushReceipts(store, binding)
  const key = receiptKey(owner, runId)
  if ((await store.get(key))?.value?.done) return alreadySaved
  const prefix = "pomodoro.v1.writer." + owner + "." + runId + "."
  const claim = prefix + UUID.string()
  let keepClaim = false
  try {
    await claimWriter(store, key, prefix, claim, binding.id)
    const previous = (await store.get(key))?.value as Receipt | undefined
    if (previous?.done) return alreadySaved
    const { task, session, note, now, checkpoints } = await prepare()
    if (String(session.sessionStartAt) !== runId || !stillConnected(binding)) throw Error("计时会话已变更")
    const ends = { ...checkpoints?.savedSegmentEnds, ...previous?.ends }
    const at = previous?.at ?? now
    let wrote = false
    let done = false
    try {
      const result = await saveCompletedSession(task, session, note, at, {
        savedSegmentEnds: ends,
        async beforeSegmentSave() {
          const [lock, receipt] = await Promise.all([store.get(fenceKey(key)), store.get(key)])
          if (!stillConnected(binding) || lock?.value?.claim !== claim || receipt?.value?.done) {
            throw Error("无法确认日历写入权限，请同步后重试。")
          }
          await checkpoints?.beforeSegmentSave?.()
        },
        onSegmentSaved(index, end) {
          wrote = true
          ends[index] = end
          checkpoints?.onSegmentSaved?.(index, end)
        },
      })
      done = true
      return { ...result, alreadySaved: false }
    } finally {
      if (done || wrote) {
        keepClaim = true
        const receipt = { writer: binding.id, at, done, ...(!done && { ends }) }
        const item = { key, claim, receipt }
        if (!Storage.set(outboxKey(binding), [...outbox(binding), item])) throw Error("日历已写入，无法保存同步回执")
        try { await deliver(store, binding, item) }
        catch (error) { console.warn("[Calendar Pomodoro] 日历已写入，将补发同步回执", error) }
      }
    }
  } finally {
    if (!keepClaim) await store.remove(claim).catch(error => console.warn("释放保存申请失败", error))
  }
}

// 页面、倒计时到期和实时活动停止都必须经过同一个入口。
export async function saveLocalTimer(task: Task, session: TimerSession, note: string, now: number, checkpoints: SaveCheckpoints) {
  const binding = cloudBinding()
  if (!binding) return { ...await saveCompletedSession(task, session, note, now, checkpoints), alreadySaved: false }
  const store = new CloudSharedData(binding.storeId)
  const runId = String(session.sessionStartAt)
  return saveSharedTimer(store, binding, binding.id, runId, async () => {
    const latest = await store.get(noteKey(binding.id, runId))
    if (latest && (!personalEntry(latest, binding) || typeof latest.value?.text !== "string")) throw Error("笔记来源异常")
    return { task, session, note: latest?.value.text ?? note, now, checkpoints }
  })
}
