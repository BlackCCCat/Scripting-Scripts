import type { Task } from "../types"
import type { TimerSession } from "./session"
import { saveCompletedSession, type SaveCheckpoints } from "./activityControl"
import { resolveTaskCalendar } from "./calendarBinding"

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

// 没有记录和主动清空笔记不同，后者必须保留空字符串。
export function validatedNote(entry: CloudSharedData.EntryValue | null, binding: Binding): string | undefined {
  if (!entry) return
  if (!personalEntry(entry, binding) || typeof entry.value?.text !== "string") throw Error("笔记来源异常")
  return entry.value.text
}

type Receipt = { writer: string; at: number; done: boolean; ends?: Record<number, number> }
type PendingNote = { key: string; text: string }
type Delivery = { key: string; claim: string; receipt: Receipt; note?: PendingNote }
const outboxKey = (binding: Binding) => "pomodoro.cloud.receipts." + binding.id
const outbox = (binding: Binding) => Storage.get<Delivery[]>(outboxKey(binding)) ?? []
const fenceKey = (key: string) => key + ".writer"
const editorKey = (key: string) => key + ".editor"

// 编辑期间从另一端取消或换到下一轮时，清理未激活的预约。未知写入者不能按超时接管。
export async function clearIdleReservations(store: CloudSharedData, binding: Binding,
  entries: CloudSharedData.EntryInfo[], activeRun?: string) {
  const prefix = receiptKey(binding.id, "")
  const active = activeRun && editorKey(prefix + activeRun)
  for (const { key, value } of entries) {
    if (key === active || !key.startsWith(prefix) || !key.endsWith(".editor") ||
        typeof value?.claim !== "string" || !stillConnected(binding)) continue
    if (!await store.get(value.claim)) await store.remove(key)
  }
}

// 预约本身不阻塞其他设备。只有关闭编辑器后提交的写入申请才有效。
async function activeWriter(store: CloudSharedData, address: string) {
  const claim = (await store.get(address))?.value?.claim
  return !!(claim && (await store.get(claim))?.value?.writing)
}

export async function writingCalendar(store: CloudSharedData, key: string) {
  return (await Promise.all([activeWriter(store, fenceKey(key)), activeWriter(store, editorKey(key))])).some(Boolean)
}

// 日历保存和 CloudKit 回执不是同一事务。断网时只补发笔记与回执，不重放 EventKit 写入。
async function deliver(store: CloudSharedData, binding: Binding, item: Delivery) {
  if (!stillConnected(binding)) throw Error("同步设置已变更")
  const existing = await store.get(item.key)
  if (!existing?.value?.done) {
    if (item.note) await store.put(item.note.key, { text: item.note.text })
    await store.put(item.key, item.receipt)
  }
  if (item.receipt.done) await Promise.all([store.remove(fenceKey(item.key)), store.remove(editorKey(item.key))])
  await store.remove(item.claim)
  Storage.set(outboxKey(binding), outbox(binding).filter(entry => entry.claim !== item.claim))
}

export async function flushReceipts(store: CloudSharedData, binding: Binding, requirePrivate = false) {
  const items = outbox(binding)
  if (!items.length && !requirePrivate) return
  await checkPrivate(store, binding.account)
  for (const item of items) await deliver(store, binding, item)
}

export function hasPendingReceipts(binding: Binding) {
  return outbox(binding).length > 0
}

type SaveInput = {
  task: Task
  session: TimerSession
  note: string
  now: number
  checkpoints?: SaveCheckpoints
  deferReceipt?: boolean
  pendingNote?: PendingNote
}
const alreadySaved = { savedCount: 0, savedDurationMs: 0, alreadySaved: true }
const writerPrefix = (owner: string, runId: string) => "pomodoro.v1.writer." + owner + "." + runId + "."

export class PendingTimerAction extends Error {}

const PREFLIGHT_TTL_MS = 60_000
const RENEW_AFTER_MS = PREFLIGHT_TTL_MS - 15_000

export type StopPreflight = {
  key: string
  readonly checkedAt: number
  renewWhileEditing: (editing: Promise<unknown>, isCurrent: () => boolean) => void
  takeClaim: () => string
  hasPendingAction: (entries: CloudSharedData.EntryInfo[]) => boolean
}

// 编辑期间只登记随机申请号，不覆盖正式写入者。编辑器被中断也不会留下占用中的锁。
export async function preflightStop(store: CloudSharedData, binding: Binding, runId: string,
  entries: CloudSharedData.EntryInfo[], checkedAt: number,
  hasPendingAction: StopPreflight["hasPendingAction"]): Promise<StopPreflight | undefined> {
  const key = receiptKey(binding.id, runId)
  const prefix = writerPrefix(binding.id, runId)
  if (entries.some(item => item.key === key || item.key === fenceKey(key) ||
      item.key === editorKey(key) || item.key.startsWith(prefix))) return
  let claim = prefix + UUID.string()
  await store.put(editorKey(key), { claim })
  return {
    key, hasPendingAction,
    get checkedAt() { return checkedAt },
    renewWhileEditing(editing, isCurrent) {
      // 60 秒限制只在本机。核实原预约即可续期，不重写云端申请，也不提前占用写入权。
      let closed = false
      const valid = () => !closed && !!claim && stillConnected(binding) && isCurrent()
      const schedule = (from: number) => setTimeout(renew, Math.max(1, from + RENEW_AFTER_MS - Date.now()))
      async function renew() {
        if (!valid()) return
        const started = Date.now()
        try {
          const [slot, receipt, writer] = await Promise.all([
            store.get(editorKey(key)), store.get(key), store.get(fenceKey(key)),
          ])
          if (!valid() || !slot || !personalEntry(slot, binding) || slot.value?.claim !== claim || receipt || writer) return
          checkedAt = started
        } catch {
          // 暂时离线时不延长有效期；提交时如已过期，仍会执行完整校验。
        }
        if (valid()) timer = schedule(started)
      }
      let timer = schedule(checkedAt)
      const stop = () => {
        closed = true
        clearTimeout(timer)
      }
      void editing.then(stop, stop)
    },
    takeClaim() {
      if (!claim) throw Error("本次保存申请已提交")
      const id = claim
      claim = ""
      return id
    },
  }
}

// 每次申请使用独立 key，避免两个设备覆盖同一把锁。先选申请者，再复核写入者。
// 如果脚本在日历写入中被杀，不能仅凭超时推断它没写入，其他设备不得自动接管。
async function electWriter(store: CloudSharedData, key: string, prefix: string, claim: string, writer: string) {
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
}

export async function saveSharedTimer(store: CloudSharedData, binding: Binding, owner: string, runId: string,
  prepare: (cloudNote?: string, reserved?: boolean) => Promise<SaveInput>, preflight?: StopPreflight & { task: Task }) {
  const key = receiptKey(owner, runId)
  const pending = hasPendingReceipts(binding)
  const age = preflight ? Date.now() - preflight.checkedAt : -1
  const prepared = !pending && owner === binding.id && preflight?.key === key && age >= 0 && age < PREFLIGHT_TTL_MS
  if (pending) await flushReceipts(store, binding)
  if (!stillConnected(binding)) throw Error("同步设置已变更")
  const prefix = writerPrefix(owner, runId)
  let claim = ""
  let keepClaim = false
  let confirmed: { calendar: Calendar; note: CloudSharedData.EntryValue | null } | undefined
  try {
    if (prepared) {
      // 先查询本机日历，避免在 EventKit 授权弹窗期间占用写入权。
      const calendar = await resolveTaskCalendar(preflight.task)
      if (!stillConnected(binding)) throw Error("同步设置已变更")
      claim = preflight.takeClaim()
      await store.put(claim, { writer: binding.id, writing: true, seen: [claim] })
      const [entries, fence, reservation, current, note, writer] = await Promise.all([
        store.entries(), store.get(fenceKey(key)), store.get(editorKey(key)), store.get(key),
        store.get(noteKey(owner, runId)), store.get(claim), checkPrivate(store, binding.account),
      ])
      if (current?.value?.done) return alreadySaved
      if (!stillConnected(binding)) throw Error("同步设置已变更")
      if (preflight.hasPendingAction(entries)) throw new PendingTimerAction("其他设备已更改计时状态")
      const applicants = entries.filter(entry => entry.key.startsWith(prefix))
      if (!fence && !current && reservation?.value?.claim === claim &&
          writer?.value?.writer === binding.id && writer.value.writing === true &&
          applicants.length === 1 && applicants[0].key === claim && applicants[0].value?.writing === true) {
        if (!calendar) throw Error("关联日历不可写，计时尚未结束")
        confirmed = { calendar, note }
      } else {
        // 先撤回预选，避免与另一台设备正在进行的选举互相阻塞。新申请不能沿用旧顺序。
        const competing = applicants.some(entry => entry.key !== claim)
        await store.remove(claim)
        claim = ""
        if (competing) await new Promise<void>(resolve => setTimeout(resolve, 120))
      }
    }
    // 编辑期间出现其他申请、列表尚未同步或预检过期时，退回完整的两阶段选举。
    if (!claim) {
      const [existing] = await Promise.all([store.get(key), checkPrivate(store, binding.account)])
      if (existing?.value?.done) return alreadySaved
      if (!stillConnected(binding)) throw Error("同步设置已变更")
      claim = prefix + UUID.string()
      await electWriter(store, key, prefix, claim, binding.id)
      if (!stillConnected(binding)) throw Error("同步设置已变更")
      await store.put(fenceKey(key), { claim })
    }
    // 拿到写入权后再读最终笔记，避免编辑期间漏掉其他设备的修改（包括清空）。
    const [receiptEntry, noteEntry] = confirmed ? [null, confirmed.note] :
      await Promise.all([store.get(key), store.get(noteKey(owner, runId))])
    const previous = receiptEntry?.value as Receipt | undefined
    if (previous?.done) return alreadySaved
    const latestNote = validatedNote(noteEntry, binding)
    if (!stillConnected(binding)) throw Error("同步设置已变更")
    const { task, session, note, now, checkpoints, deferReceipt, pendingNote } = await prepare(latestNote, !!confirmed)
    if (String(session.sessionStartAt) !== runId || !stillConnected(binding)) throw Error("计时会话已变更")
    const ends = { ...checkpoints?.savedSegmentEnds, ...previous?.ends }
    const at = previous?.at ?? now
    let wrote = false
    let done = false
    try {
      const result = await saveCompletedSession(task, session, note, at, {
        calendar: confirmed?.calendar,
        savedSegmentEnds: ends,
        async beforeSegmentSave() {
          // 预约路径刚完成首段核验，后续每段仍须重新确认所有权和回执。
          if (!confirmed || wrote) {
            const [lock, receipt, other, writer] = await Promise.all([
              store.get(confirmed ? editorKey(key) : fenceKey(key)), store.get(key),
              confirmed ? store.get(fenceKey(key)) : activeWriter(store, editorKey(key)),
              store.get(claim),
            ])
            if (lock?.value?.claim !== claim || receipt?.value?.done || other || !writer?.value?.writing) {
              throw Error("无法确认日历写入权限，请同步后重试。")
            }
          }
          if (!stillConnected(binding)) throw Error("同步设置已变更")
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
        const item = { key, claim, receipt, ...(pendingNote && { note: pendingNote }) }
        if (!Storage.set(outboxKey(binding), [...outbox(binding), item])) throw Error("日历已写入，无法保存同步回执")
        // 页面保存成功后由 publishCloudState 先发最终笔记、再发回执，期间保留写入权。
        // 独立 Intent、远端停止和部分失败仍在返回前提交，避免实例退出或重试时丢失进度。
        if (!done || !deferReceipt) {
          try { await deliver(store, binding, item) }
          catch (error) { console.warn("[Calendar Pomodoro] 日历已写入，将补发同步回执", error) }
        }
      } else if (pendingNote && stillConnected(binding)) {
        // 首段就失败时没有回执，但其他设备重试前仍需看到用户刚确认的笔记。
        await store.put(pendingNote.key, { text: pendingNote.text })
      }
    }
  } finally {
    if (claim && !keepClaim) await store.remove(claim).catch(error => console.warn("释放保存申请失败", error))
  }
}

type CompletionEdit = {
  bindingId: string
  original: string
  confirmOverwrite: () => Promise<boolean>
  preflight?: StopPreflight
}

class NoteConflict extends Error {
  constructor(readonly latest: string) { super("其他设备更新了笔记") }
}

// 页面、倒计时到期和实时活动停止都必须经过同一个入口。
export async function saveLocalTimer(task: Task, session: TimerSession, note: string, now: number,
  checkpoints: SaveCheckpoints & { onNoteResolved: (text: string) => void }, edit?: CompletionEdit) {
  const binding = cloudBinding()
  if (edit && binding?.id !== edit.bindingId) throw Error("同步设置已变更")
  if (!binding) return { ...await saveCompletedSession(task, session, note, now, checkpoints), alreadySaved: false }
  const store = new CloudSharedData(binding.storeId)
  const runId = String(session.sessionStartAt)
  let original = edit?.original
  let preflight = edit?.preflight
  while (true) {
    try {
      return await saveSharedTimer(store, binding, binding.id, runId, async (latest, reserved) => {
        let text = latest ?? note
        let pendingNote: PendingNote | undefined
        if (edit && note !== original && note !== latest) {
          if (latest !== undefined && latest !== original) throw new NoteConflict(latest)
          const key = noteKey(binding.id, runId)
          if (reserved) pendingNote = { key, text: note }
          else await store.put(key, { text: note })
          text = note
        }
        checkpoints.onNoteResolved(text)
        return { task, session, note: text, now, checkpoints, deferReceipt: !!edit, pendingNote }
      }, preflight && { ...preflight, task })
    } catch (error) {
      // 不持有云端写入权等待用户确认。重新申请时再核实回执和笔记。
      if (!edit || !(error instanceof NoteConflict)) throw error
      preflight = undefined
      original = error.latest
      if (!await edit.confirmOverwrite()) note = original
    }
  }
}
