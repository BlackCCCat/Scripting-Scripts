import { aggregateSSE } from "./chat"
import { credential, recordLocalClaim } from "./store"
import { growthEventCount, growthEvents, supportsGrowthEvent } from "./taskEvents"
import { acceptTask, adoptFirstBuddy, claimTask, listTasks, readBuddyPresence, reportGrowthEvents, requestTaskConversation, timeOrderedId, type GrowthTask } from "./upstream"

const automated = new Set(["chat_5", "first_buddy", "Model_chat_GLM5.2"])
const chatPrompts = ["你好，请用一句话介绍自己", "一年有几个季度？", "一小时有多少分钟？", "请用一句话介绍月球", "请用一句话介绍太阳"]
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
export type TaskOutcome = { status: "done" | "pending"; message: string }
export type TaskRunEntry = { uid: string; code: string; title: string; status: "done" | "pending" | "skipped" | "failed"; message: string }

export function taskAction(task: GrowthTask): string {
  if (task.claimed) return "已领取"
  if (task.locked) return "未解锁"
  if (task.claimable && task.task_code !== "first_buddy") return "领取奖励"
  if ((automated.has(task.task_code) || supportsGrowthEvent(task)) && !task.miniprogram) return "推进并领奖"
  return ["accepted", "completed"].includes(task.accept_status) ? "等待进度" : "接受任务"
}

export function canProcessTask(task: GrowthTask, canWrite: boolean): boolean {
  return canWrite && !["等待进度", "已领取", "未解锁"].includes(taskAction(task))
}

export function canAutoProcessTask(task: GrowthTask, canWrite: boolean): boolean {
  return canWrite && !task.claimed && !task.locked &&
    ((task.claimable && task.task_code !== "first_buddy") || ((automated.has(task.task_code) || supportsGrowthEvent(task)) && !task.miniprogram))
}

export function taskUnavailableReason(task: GrowthTask, canWrite: boolean): string {
  if (!canWrite) return "国际区任务当前仅支持查询"
  if (task.locked) return "尚未解锁"
  if (task.claimed) return "已领取"
  if (task.accept_status === "completed") return "上游标记已完成，但进度未达领奖条件"
  return task.accept_status === "accepted" ? "已接受，当前脚本没有该任务的推进动作" : "尚未支持自动推进，可在账号详情单独接受"
}

export function showInTodayTasks(task: GrowthTask, day: string): boolean {
  return !task.claimed || [task.completedAt, task.claimedAt].some(time => time != null && new Date(time).toDateString() === day)
}

const readTask = async (uid: string, code: string) => (await listTasks(uid)).find(item => item.task_code === code)
const reachedGoal = (task: GrowthTask) => task.claimed || task.claimable

async function pollTask(uid: string, code: string, finished: (task: GrowthTask) => boolean): Promise<GrowthTask | undefined> {
  let task: GrowthTask | undefined
  for (let i = 0; i < 4; i++) {
    await wait(i ? 3000 : 1500)
    task = await readTask(uid, code)
    if (task && finished(task)) break
  }
  return task
}

async function confirmClaim(uid: string, task: GrowthTask): Promise<TaskOutcome> {
  let submitted = false
  let failure: unknown
  try { submitted = await claimTask(uid, task) } catch (error) { failure = error }
  let claimed = false
  try { claimed = (await pollTask(uid, task.task_code, item => item.claimed))?.claimed === true }
  catch (error) {
    if (failure) throw failure
    const reason = error instanceof Error ? error.message : String(error)
    return { status: "pending", message: `领取状态回查失败：${reason}` }
  }
  if (claimed) {
    if (submitted) recordLocalClaim(uid, task.task_code)
    return { status: "done", message: "上游已确认领取" }
  }
  if (failure) throw failure
  return { status: "pending", message: "领奖请求已发送，等待上游确认领取" }
}

async function chatAndReport(uid: string, prompt: string): Promise<void> {
  const model = "glm-5.2"
  const { conversationId, frames, sentAt } = await requestTaskConversation(uid, model, prompt)
  const reply = aggregateSSE(frames.replace(/^data:[ \t]*\[(?:完成|✅完成)\][ \t]*\r?$/gm, "data: [DONE]"), model)
  const choices = reply.choices as Array<{ message: { content?: string } }>
  if (!choices[0]?.message.content?.trim()) throw new Error("任务对话没有返回正文")
  const requestId = timeOrderedId()
  const common = { userId: uid, conversationId, requestId, requestModelId: model, requestModelName: "GLM-5.2",
    ideName: "web-Agents", ideType: "web-Agents", mode: "craft", reportDelay: 0 }
  const usage = reply.usage as { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | undefined
  await reportGrowthEvents(uid, [
    { ...common, eventCode: "chat_request_send", timestamp: sentAt, inputLength: prompt.length },
    { ...common, eventCode: "chat_message_send", timestamp: sentAt, messageId: requestId, historyCount: 1 },
    { ...common, eventCode: "chat_request_response", timestamp: Date.now(), messageId: reply.id,
      inputToken: usage?.prompt_tokens, outputToken: usage?.completion_tokens, totalToken: usage?.total_tokens },
  ])
}

const buddyChecks = new Map<string, Promise<boolean>>()
async function ensureBuddy(uid: string): Promise<boolean> {
  const pending = buddyChecks.get(uid)
  if (pending) return pending
  const action = (async () => {
    if (await readBuddyPresence(uid)) return false
    try { await adoptFirstBuddy(uid) }
    catch (error) {
      if (!(error instanceof Error && /first_buddy task not completed/i.test(error.message))) throw error
      await chatAndReport(uid, chatPrompts[0])
      await wait(2000)
      await adoptFirstBuddy(uid)
    }
    for (let i = 0; i < 3; i++) {
      await wait(1500)
      if (await readBuddyPresence(uid)) return true
    }
    throw new Error("领养请求已发送，上游尚未确认 Buddy 实例")
  })()
  buddyChecks.set(uid, action)
  try { return await action } finally { buddyChecks.delete(uid) }
}

async function buddyOutcome(uid: string, task?: GrowthTask): Promise<TaskOutcome | undefined> {
  const created = await ensureBuddy(uid)
  if (!created && (!task || task.claimed || task.locked)) return
  if (task?.claimed) return { status: "done", message: "上游已确认补建 Buddy 实例" }
  const latest = task ? await pollTask(uid, task.task_code, item => item.claimed) : undefined
  return latest?.claimed
    ? { status: "done", message: "上游已确认 Buddy 实例及任务领取" }
    : { status: "pending", message: "上游已确认 Buddy 实例，任务领取尚未确认" }
}

async function processTaskImpl(uid: string, selected: GrowthTask, checkBuddy: boolean): Promise<TaskOutcome> {
  const account = credential(uid)
  if (!account || account.site !== "cn" || account.enterpriseId) throw new Error("该账号任务只支持查看")
  const code = selected.task_code
  let task = await readTask(uid, code)
  if (!task) throw new Error("任务已不在上游列表中")
  if (task.claimed) return { status: "done", message: "上游已确认领取" }
  if (task.locked) throw new Error("任务尚未解锁")
  if (code === "first_buddy") return (await buddyOutcome(uid, task)) ?? { status: "pending", message: "上游已确认 Buddy 实例，任务领取尚未确认" }
  if (task.claimable) return confirmClaim(uid, task)
  if (!["accepted", "completed"].includes(task.accept_status) && task.task_type !== "auto" && code !== "chat_5") {
    try { await acceptTask(uid, task) }
    catch (error) {
      if (!checkBuddy || !(error instanceof Error && /prerequisite not met:\s*first_buddy/i.test(error.message))) throw error
      if (!await ensureBuddy(uid)) throw error
      await acceptTask(uid, task)
    }
    task = await readTask(uid, code)
    if (!task || !["accepted", "completed", "claimed"].includes(task.accept_status)) throw new Error("接受请求已发送，但上游未确认登记")
  }
  if (task.claimed) return { status: "done", message: "上游已确认领取" }
  if (task.claimable && !task.locked) return confirmClaim(uid, task)
  if (!(automated.has(task.task_code) || supportsGrowthEvent(task)) || task.miniprogram)
    return { status: "pending", message: "已接受任务，等待上游记录进度" }

  if (code === "chat_5" || code === "Model_chat_GLM5.2") {
    const target = task.target || (code === "chat_5" ? 5 : 1)
    const count = Math.max(0, Math.min(code === "chat_5" ? 5 : 1, target - (task.current ?? 0)))
    for (let i = 0; i < count && task && !reachedGoal(task) && !task.locked && !task.miniprogram; i++) {
      const before = task.current ?? 0
      await chatAndReport(uid, chatPrompts[Math.trunc(before) % chatPrompts.length])
      task = await pollTask(uid, code, item => reachedGoal(item) || item.locked || (item.current ?? 0) > before)
      if (!task || !reachedGoal(task) && (task.current ?? 0) <= before) break
    }
  } else {
    const count = growthEventCount(task)
    if (!count) return { status: "pending", message: "进度已达目标，等待上游开放领奖" }
    await wait(1050)
    for (let i = 0; i < count; i++) {
      await reportGrowthEvents(uid, growthEvents(uid, task, i))
      if (i + 1 < count) await wait(1050)
    }
    task = await pollTask(uid, code, reachedGoal)
  }

  if (!task) return { status: "pending", message: "动作已执行，但回读时任务消失" }
  if (task.claimed) return { status: "done", message: "上游已确认领取" }
  if (task.claimable && !task.locked) return confirmClaim(uid, task)
  return { status: "pending", message: "动作已发送，进度尚未入账，请稍后扫描确认" }
}

const activeTasks = new Map<string, Promise<TaskOutcome>>()
export async function processTask(uid: string, task: GrowthTask, checkBuddy = true): Promise<TaskOutcome> {
  const key = `${uid}:${task.task_code}`
  const pending = activeTasks.get(key)
  if (pending) return pending
  const action = processTaskImpl(uid, task, checkBuddy)
  activeTasks.set(key, action)
  try { return await action } finally { activeTasks.delete(key) }
}

export async function runTaskBatch(uid: string, tasks: GrowthTask[], onEntry: (entry: TaskRunEntry) => void): Promise<void> {
  const account = credential(uid)
  if (!account) throw new Error("账号凭据不存在")
  const canWrite = account.site === "cn" && !account.enterpriseId
  const emit = (task: GrowthTask, status: TaskRunEntry["status"], message: string) => onEntry({ uid, code: task.task_code, title: task.title, status, message })
  const pending = tasks.filter(task => !task.claimed)
  const skipped = pending.filter(task => !canAutoProcessTask(task, canWrite))
  if (!canWrite) {
    for (const task of skipped) emit(task, "skipped", taskUnavailableReason(task, canWrite))
    return
  }
  const priority = (task: GrowthTask) => task.claimable ? 0 : 1
  const candidates = pending.filter(task => canAutoProcessTask(task, canWrite)).sort((a, b) => priority(a) - priority(b))
  const attempted = new Set<string>()
  const buddyTask = tasks.find(task => task.task_code === "first_buddy")
  if ((!buddyTask?.locked || buddyTask.claimed) && tasks.some(task => !task.miniprogram)) {
    attempted.add("first_buddy")
    try {
      const outcome = await buddyOutcome(uid, buddyTask)
      if (outcome) onEntry({ uid, code: "first_buddy", title: buddyTask?.title || "首只 Buddy", ...outcome })
    } catch (error) {
      onEntry({ uid, code: "first_buddy", title: buddyTask?.title || "首只 Buddy", status: "failed", message: error instanceof Error ? error.message : String(error) })
    }
  }
  async function run(task: GrowthTask) {
    attempted.add(task.task_code)
    try {
      const outcome = await processTask(uid, task, false)
      emit(task, outcome.status, outcome.message)
    } catch (error) { emit(task, "failed", error instanceof Error ? error.message : String(error)) }
  }
  for (const task of candidates) {
    if (!attempted.has(task.task_code)) await run(task)
  }
  try {
    const latest = await listTasks(uid)
    for (const task of latest) {
      if (canAutoProcessTask(task, canWrite) && !attempted.has(task.task_code)) await run(task)
    }
  } finally {
    for (const task of skipped) {
      if (!attempted.has(task.task_code)) emit(task, "skipped", taskUnavailableReason(task, canWrite))
    }
  }
}
