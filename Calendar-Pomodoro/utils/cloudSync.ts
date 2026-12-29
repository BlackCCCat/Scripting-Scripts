import type { Task } from "../types"
import { activityState, changeSessionPhase } from "./activityControl"
import { closeControlSession, controlWithoutMain, loadControlSnapshot, saveControlNote, type LiveControlAction } from "./liveActivityControls"
import { saveLocalSession, type TimerSession } from "./session"
import {
  CONFIG, NOTE, checkPrivate, clearIdleReservations, cloudBinding, flushReceipts, hasPendingReceipts, noteKey, personalEntry,
  preflightStop, receiptKey, saveSharedTimer, stillConnected, validatedNote, writingCalendar, type Binding, type StopPreflight,
} from "./cloudStop"
import { localProgress, type ProgressSample } from "./taskDurations"

export { cloudBinding }
const CACHE = "pomodoro.cloud.peers"
const REVISION = "pomodoro.cloud.revision"
const DEVICE = "pomodoro.v1.device."
const COMMAND = "pomodoro.v1.command."

type FocusData = Pick<TimerSession, "segments" | "segmentStartAt" | "accumulatedMs"> &
  Pick<Task, "calendarTitle" | "calendarSourceTitle" | "calendarSourceType" | "syncMindfulMinutes">
type Clock = {
  taskId: string
  title: string
  runId: string
  version: number
  commandKey?: string
  focus?: FocusData
  from: number
  to: number
  pausedAt: number | null
  countsDown: boolean
  countdownTotalMs?: number
  saving: boolean
  saveFailed: boolean
}
type DeviceState = {
  id: string
  name: string
  clock: Clock | null
  progress: ProgressSample[]
}
type Command = {
  target: string
  runId: string
  version: number
  after?: string
  action: LiveControlAction
  at: number
}
type QueuedCommand = Command & { key: string }
type CloudPeer = DeviceState & { pending: LiveControlAction | null; commands?: QueuedCommand[]; note?: string }
export type CloudTimer = CloudPeer & { clock: Clock }
export type NoteTarget = { owner: string | null; runId: string; content: string }

// 保留发起端的原始时钟用于版本校验。主页和计时页都按本机点击时刻预演尚未确认的操作。
export function projectedCloudClock({ clock, commands }: CloudTimer) {
  for (const command of commands ?? []) {
    if (command.action === "pause" && clock.pausedAt === null) {
      const pausedAt = Math.min(clock.to, Math.max(clock.from, command.at))
      clock = { ...clock, pausedAt, saveFailed: false }
    } else if (command.action === "resume" && clock.pausedAt !== null) {
      const shift = Math.max(0, command.at - clock.pausedAt)
      clock = {
        ...clock, from: clock.countsDown ? clock.pausedAt + shift : clock.from + shift,
        to: clock.to + shift, pausedAt: null, saveFailed: false,
      }
    }
  }
  return clock
}

// 远端只提供视图数据，不创建本机会话或第二个到期保存定时器。
export function cloudTimerDisplay(timer: CloudTimer, now: number) {
  const clock = projectedCloudClock(timer)
  const time = clock.pausedAt ?? now
  const paused = clock.pausedAt !== null
  const countdownTotalMs = clock.countsDown
    ? clock.countdownTotalMs ?? Math.max(0, clock.to - Number(clock.runId)) : 0
  return {
    timerFrom: new Date(clock.from),
    timerTo: new Date(clock.to),
    timerPauseTime: paused ? new Date(time) : undefined,
    timerCountsDown: clock.countsDown,
    elapsedMs: clock.countsDown
      ? Math.max(0, countdownTotalMs - Math.max(0, clock.to - time))
      : Math.max(0, time - clock.from),
    countdownTotalMs,
    modeText: clock.countsDown ? "倒计时" : "正计时",
    statusText: clock.saving ? "正在保存" : clock.saveFailed ? "保存失败" : paused ? "已暂停" : "计时中",
    paused,
  }
}

export const cloudPeers = () => Storage.get<CloudPeer[]>(CACHE) ?? []
export const cloudRevision = () => Storage.get<number>(REVISION) ?? 0
const listeners = new Set<() => void>()

export function observeCloudCache(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

function updateCache(peers: CloudPeer[], force = false) {
  if (!force && JSON.stringify(peers) === JSON.stringify(cloudPeers())) return
  Storage.set(CACHE, peers)
  Storage.set(REVISION, cloudRevision() + 1)
  for (const notify of [...listeners]) notify()
}

export async function chooseCloudStore() {
  if (typeof CloudSharedData === "undefined") throw Error("请更新 Scripting 后再开启 iCloud 同步")
  const info = await CloudSharedData.presentStorePicker({
    prompt: "两端选择同一个未共享的番茄钟专用数据源。",
    defaultName: "Calendar Pomodoro",
    inviteAfterCreate: false,
  })
  if (!info) return false
  if (!info.isOwner || info.permission === "readOnly" || (info.participantCount ?? 1) > 1) {
    throw Error("请选择自己未共享、可写的 iCloud 数据源")
  }
  const store = new CloudSharedData(info.id)
  const account = await store.currentUserRecordId()
  if (!account || await store.shareInfo()) throw Error("请使用本人未共享的 iCloud 数据源")
  const binding: Binding = { storeId: info.id, name: info.name, account, id: UUID.string() }
  const current = loadControlSnapshot()
  if (current?.note && (current.phase === "running" || current.phase === "paused")) {
    await store.put(noteKey(binding.id, current.runId), { text: current.note })
  }
  saveLocalSession(current && ["running", "paused", "saving"].includes(current.phase) ? current.session : null)
  if (!Storage.set(CONFIG, binding)) throw Error("无法保存同步设置")
  updateCache([], true)
  await syncCloud()
  return true
}

export async function disableCloud() {
  const binding = cloudBinding()
  if (!binding) return
  // 即便网络不可用或授权已撤销，也要先停掉本机监听。
  Storage.remove(CONFIG)
  outgoing.clear()
  updateCache([], true)
  await enqueue(async () => {
    const store = new CloudSharedData(binding.storeId)
    try {
      await store.remove(DEVICE + binding.id)
      const current = loadControlSnapshot()
      if (current) await store.remove(noteKey(binding.id, current.runId))
    } catch {
      throw Error("本机已关闭同步，但未能移除云端的设备状态。")
    }
  })
}

// 分段与时钟在同一条记录中发布。日历 ID、活动 ID 不跨设备，笔记独立同步。
function deviceState(id: string): DeviceState {
  const current = loadControlSnapshot()
  let clock: Clock | null = null
  if (current && current.phase !== "stopped" && current.phase !== "cancelled") {
    const version = current.phaseVersion ?? current.updatedAt
    const state = activityState(current.task, current.session, current.cloudCommand?.at ?? version)
    clock = {
      taskId: current.task.id, title: state.title, runId: current.runId, version,
      commandKey: current.cloudCommand?.key,
      focus: {
        segments: current.session.segments ?? [], segmentStartAt: current.session.segmentStartAt,
        accumulatedMs: current.session.accumulatedMs, calendarTitle: current.task.calendarTitle,
        calendarSourceTitle: current.task.calendarSourceTitle, calendarSourceType: current.task.calendarSourceType,
        syncMindfulMinutes: current.task.syncMindfulMinutes,
      },
      from: state.from, to: state.to, pausedAt: state.pauseTime ?? null,
      countdownTotalMs: (current.session.countdownSeconds ?? 0) * 1000,
      countsDown: state.countsDown, saving: current.phase === "saving", saveFailed: !!current.saveFailed,
    }
  }
  return { id, name: Device.isMac ? "Mac" : Device.model, clock, progress: localProgress() }
}

function validTime(value: number) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000
}

function validState(data: DeviceState, key: string) {
  if (!data || typeof data.id !== "string" || key !== DEVICE + data.id || typeof data.name !== "string" ||
      !Array.isArray(data.progress) || !data.progress.every(item =>
        item && typeof item.id === "string" && validTime(item.at) && validTime(item.ms))) return false
  const c = data.clock
  return c === null || !!c && typeof c.taskId === "string" && typeof c.title === "string" &&
    typeof c.runId === "string" && validTime(Number(c.runId)) && validTime(c.version) && validTime(c.from) && validTime(c.to) &&
    c.to >= c.from && typeof c.countsDown === "boolean" &&
    (c.countdownTotalMs == null || validTime(c.countdownTotalMs)) &&
    (c.pausedAt === null || validTime(c.pausedAt) && c.pausedAt >= c.from && c.pausedAt <= c.to)
}

function matches(command: Command, state: DeviceState) {
  const clock = state.clock
  return !!clock && command.target === state.id && command.runId === clock.runId &&
    (command.after ? command.after === clock.commandKey : command.version === clock.version) && !clock.saving &&
    (command.action === "stop" || command.action === "cancel" ||
      command.action === (clock.pausedAt === null ? "pause" : "resume"))
}

// 同一脚本实例串行执行读写，避免较早的上传覆盖刚结束的计时。
let queue = Promise.resolve()
function enqueue(job: () => Promise<void>) {
  const next = queue.then(job)
  queue = next.catch(() => {})
  return next
}

// 恢复前先按本轮 ID 核实回执，避免先重建已结束的实时活动，或触发过期倒计时。
export async function checkSavedOnRestore(runId: string) {
  const binding = cloudBinding()
  if (!binding) return
  const current = loadControlSnapshot()
  if (current?.runId !== runId || current.phase === "stopped" || current.phase === "cancelled") return
  const store = new CloudSharedData(binding.storeId)
  await flushReceipts(store, binding)
  const entry = await store.get(receiptKey(binding.id, runId))
  if (!entry?.value?.done || !personalEntry(entry, binding)) return
  await checkPrivate(store, binding.account)
  if (stillConnected(binding) && loadControlSnapshot()?.runId === runId) await closeControlSession(runId, "stopped")
}

// 编辑器可能停留很久，必须按打开时的设备及会话提交，不能写到下一轮计时。
export async function saveCloudNote(target: NoteTarget, text: string, overwrite = false) {
  const binding = cloudBinding()
  if (!binding) {
    if (target.owner) throw Error("已关闭 iCloud 同步")
    saveControlNote(target.runId, text)
    return
  }
  await enqueue(async () => {
    const store = new CloudSharedData(binding.storeId)
    const owner = target.owner ?? binding.id
    const key = noteKey(owner, target.runId)
    const finishKey = receiptKey(owner, target.runId)
    const [entry, remote, receipt, writing] = await Promise.all([
      store.get(key), target.owner ? store.get(DEVICE + owner) : null, store.get(finishKey),
      writingCalendar(store, finishKey), checkPrivate(store, binding.account),
    ])
    const clock = target.owner ? remote?.value?.clock : deviceState(binding.id).clock
    if (!stillConnected(binding) || receipt?.value?.done || writing || clock?.runId !== target.runId || clock.saving) {
      throw Error("本次计时已结束或已变更，笔记未保存")
    }
    const latestNote = validatedNote(entry, binding)
    if (!overwrite && latestNote !== undefined && latestNote !== target.content && latestNote !== text) {
      throw Object.assign(Error("另一台设备已修改笔记，是否用本次编辑覆盖？"), { code: "NOTE_CONFLICT" })
    }
    if (latestNote !== text) await store.put(key, { text })
    if (!stillConnected(binding)) return
    if (!target.owner) saveControlNote(target.runId, text)
    else updateCache(cloudPeers().map(peer => peer.id === owner && peer.clock?.runId === target.runId
      ? { ...peer, note: text } : peer))
  })
}

// 上传前就更新本机；旧的云端读取结果不能把尚未确认的操作冲掉。
const outgoing = new Map<string, QueuedCommand>()

function withCommands(peer: DeviceState, commands: QueuedCommand[]): CloudPeer {
  return { ...peer, pending: commands[commands.length - 1]?.action ?? null, commands }
}

// 首条操作校验会话版本，后续操作必须接在指定的上一条之后。发起端自行切换状态会打断这条链。
function commandChain(state: DeviceState, commands: QueuedCommand[]) {
  const chain: QueuedCommand[] = []
  let next = commands.find(command => matches(command, state))
  while (next) {
    const previous = next
    chain.push(previous)
    if (previous.action === "stop" || previous.action === "cancel") break
    next = commands.find(command => command.after === previous.key && command.target === state.id &&
      command.runId === previous.runId && command.action !== previous.action && !chain.includes(command))
  }
  return chain
}

// 操作端不接管计时器，只用最新快照和未确认的暂停/继续还原本次结算。
async function stopOnThisDevice(store: CloudSharedData, binding: Binding, peer: CloudPeer,
  stop: QueuedCommand, localTask?: Task) {
  const { target, runId } = stop
  await saveSharedTimer(store, binding, target, runId, async note => {
    const device = await store.get(DEVICE + target)
    if (!device || !personalEntry(device, binding) || !validState(device.value, DEVICE + target)) {
      throw Error("无法核实计时和笔记，请同步后重试")
    }
    const state: DeviceState = device.value
    const clock = state.clock
    if (!clock || clock.runId !== runId || clock.saving) throw Error("计时已结束或正在保存")
    const focus = clock.focus
    if (!focus || typeof focus.calendarTitle !== "string" || !Array.isArray(focus.segments) ||
        !validTime(focus.accumulatedMs) || (clock.countsDown && !clock.countdownTotalMs) ||
        (clock.pausedAt === null && (focus.segmentStartAt == null || !validTime(focus.segmentStartAt)))) {
      throw Error("缺少完整计时分段，请在发起设备更新脚本并同步一次")
    }
    let end = Number(runId)
    let completedMs = 0
    for (const segment of focus.segments) {
      if (!segment || !validTime(segment.startAt) || !validTime(segment.endAt) ||
          segment.startAt < end || segment.endAt <= segment.startAt) throw Error("同步的计时分段异常")
      completedMs += segment.endAt - segment.startAt
      end = segment.endAt
    }
    if (completedMs !== focus.accumulatedMs) throw Error("同步的计时分段不完整，请刷新后再试")
    if (focus.segmentStartAt != null && focus.segmentStartAt < end) throw Error("同步的计时分段重叠")
    const pending = commandChain(state, [...(peer.commands ?? []), stop])
    if (pending[pending.length - 1]?.key !== stop.key) throw Error("计时状态已变化，请同步后重试")
    let session: TimerSession = {
      taskId: clock.taskId, sessionStartAt: Number(runId), segmentStartAt: focus.segmentStartAt,
      accumulatedMs: focus.accumulatedMs, segments: focus.segments, countdownSeconds: (clock.countdownTotalMs ?? 0) / 1000,
      running: clock.pausedAt === null, paused: clock.pausedAt !== null,
    }
    for (const command of pending) {
      if (command.action === "stop") break
      session = changeSessionPhase(session, command.action === "pause", command.at)
    }
    const task: Task = {
      id: clock.taskId, name: clock.title, calendarTitle: focus.calendarTitle,
      calendarSourceTitle: focus.calendarSourceTitle, calendarSourceType: focus.calendarSourceType,
      calendarId: localTask?.id === clock.taskId && localTask.calendarTitle === focus.calendarTitle &&
        localTask.calendarSourceTitle === focus.calendarSourceTitle && localTask.calendarSourceType === focus.calendarSourceType
        ? localTask.calendarId : "",
      syncMindfulMinutes: focus.syncMindfulMinutes,
    }
    return { task, session, note: note ?? peer.note ?? "", now: stop.at }
  })
  for (const [key, cmd] of outgoing) if (cmd.target === target && cmd.runId === runId) outgoing.delete(key)
  if (!stillConnected(binding)) return
  updateCache(cloudPeers().map(item => item.id === target && item.clock?.runId === runId
    ? { ...item, clock: null, commands: [], pending: null, note: "" } : item))
  await store.put(DEVICE + binding.id, deviceState(binding.id)).catch(error => console.warn("稍后同步任务进度", error))
}

export function sendCloudAction(peer: CloudPeer, action: LiveControlAction, localTask?: Task) {
  const binding = cloudBinding()
  const clock = peer.clock
  if (!binding || !clock || peer.id === binding.id) throw Error("计时会话已变更")
  const peers = cloudPeers()
  const current = peers.find(item => item.id === peer.id)
  const commands = current?.commands ?? []
  const previous = commands[commands.length - 1]
  const command: QueuedCommand = {
    key: COMMAND + UUID.string(), target: peer.id, runId: clock.runId, version: clock.version,
    after: previous?.key, action, at: Date.now(),
  }
  if (!current?.clock || current.clock.runId !== clock.runId || current.clock.version !== clock.version ||
      current.pending === "stop" || current.pending === "cancel" ||
      (previous ? previous.action === action : !matches(command, current))) {
    throw Error("计时状态已变化，请刷新后再试")
  }
  outgoing.set(command.key, command)
  updateCache(peers.map(item => item.id === peer.id ? withCommands(item, [...commands, command]) : item))
  return enqueue(async () => {
    if (!outgoing.has(command.key) || !stillConnected(binding)) return
    const store = new CloudSharedData(binding.storeId)
    const latest = cloudPeers().find(item => item.id === peer.id)
    if (!latest?.commands?.some(item => item.key === command.key)) {
      throw Error("计时状态已变化，请刷新后再试")
    }
    // 停止不再向发起设备发送保存指令，只在本机写入后发布回执。
    if (action === "stop") return stopOnThisDevice(store, binding, current, command, localTask)
    // 暂停、继续、取消仍由发起设备同步到本机计时器和实时活动。
    await checkPrivate(store, binding.account)
    if (!stillConnected(binding)) return
    const { key, ...value } = command
    await store.put(key, value)
  }).catch(error => {
    outgoing.delete(command.key)
    if (stillConnected(binding)) updateCache(cloudPeers().map(item => {
      const index = item.commands?.findIndex(c => c.key === command.key) ?? -1
      if (!item.commands || index < 0) return item
      // 上传失败时，依赖这一步的后续操作也不能独立执行。
      for (const c of item.commands.slice(index)) outgoing.delete(c.key)
      return withCommands(item, item.commands.slice(0, index))
    }))
    throw error
  })
}

function queuedCommands(personal: CloudSharedData.EntryInfo[]): QueuedCommand[] {
  return personal.filter(({ key, value }) =>
    key.startsWith(COMMAND) && value && typeof value.target === "string" &&
    ["pause", "resume", "stop", "cancel"].includes(value.action) &&
    validTime(value.at) && value.at <= Date.now() + 300000)
    .map(({ key, value }) => ({ ...value, key }))
}

async function reconcile(store: CloudSharedData, binding: Binding) {
  await flushReceipts(store, binding)
  const entries = await store.entries()
  if (!stillConnected(binding)) return
  const personal = entries.filter(entry => personalEntry(entry, binding))
  const finished = new Set(personal.filter(entry => entry.value?.done === true).map(entry => entry.key))
  const notes = new Map(personal.filter(entry => entry.key.startsWith(NOTE) && typeof entry.value?.text === "string")
    .map(entry => [entry.key, entry.value.text as string]))
  const commands = queuedCommands(personal).sort((a, b) => a.at - b.at || a.key.localeCompare(b.key))
  const incoming = commands.filter(command => command.target === binding.id)
  const previous = personal.find(entry => entry.key === DEVICE + binding.id)?.value
  const current = loadControlSnapshot()
  if (current && finished.has(receiptKey(binding.id, current.runId)) &&
      (current.phase === "running" || current.phase === "paused")) {
    await checkPrivate(store, binding.account)
    if (!stillConnected(binding)) return
    const latest = loadControlSnapshot()
    if (latest?.runId === current.runId && (latest.phase === "running" || latest.phase === "paused")) {
      await closeControlSession(current.runId, "stopped")
    }
  } else if (current) {
    const note = notes.get(noteKey(binding.id, current.runId))
    if (note !== undefined && note !== current.note) saveControlNote(current.runId, note)
  }
  // 没有待处理指令且本机状态未变时复用快照；经过异步校验或操作后必须重读。
  const snapshot = incoming.length ? null : deviceState(binding.id)
  const needsSync = !snapshot || !sameState(previous, snapshot)
  if (needsSync) await checkPrivate(store, binding.account)
  const chain = incoming.length ? commandChain(deviceState(binding.id), incoming) : []
  for (const value of chain) {
    if (!stillConnected(binding)) return
    // 旧会话、已执行或冲突的命令只做清理。复用实时活动的本机保存流程。
    if (!matches(value, deviceState(binding.id))) break
    try {
      // 旧版本遗留的停止指令也经过共享保存入口，已确认的会话不会重写日历。
      await controlWithoutMain(value.action, value.runId, value.at, value.key)
    } catch (error) {
      console.warn("[Calendar Pomodoro] 未能执行 iCloud 操作", error)
      break
    }
  }
  if (!stillConnected(binding)) return
  const local = needsSync ? deviceState(binding.id) : snapshot
  // 先确认新状态已写入，再移除命令；即使清理失败，版本也已变化，不能再次写日历。
  if (needsSync && !sameState(previous, local)) await store.put(DEVICE + binding.id, local)
  if (!stillConnected(binding)) return
  const list: CloudPeer[] = []
  const pending = [...outgoing.values(), ...commands.filter(command => !outgoing.has(command.key))]
  for (const { key, value } of personal) {
    if (!key.startsWith(DEVICE) || !validState(value, key) || value.id === binding.id) continue
    if (value.clock && finished.has(receiptKey(value.id, value.clock.runId))) {
      list.push({ ...value, clock: null, note: "", pending: null })
      continue
    }
    const note = value.clock ? notes.get(noteKey(value.id, value.clock.runId)) : undefined
    const actions = value.clock?.saving
      ? pending.filter(c => c.target === value.id && c.runId === value.clock.runId && c.action === "stop")
      : commandChain(value, pending)
    list.push({ ...withCommands(value, actions), note: note ?? "" })
  }
  for (const [key, command] of outgoing) {
    if (list.some(peer => peer.id === command.target && !peer.commands?.some(c => c.key === key))) outgoing.delete(key)
  }
  updateCache(list.sort((a, b) => a.id.localeCompare(b.id)))
  for (const command of incoming) {
    if (local.clock?.saving && local.clock.runId === command.runId) continue
    if (matches(command, local)) continue
    // 同一批操作可能分次可见，保留依赖尚未送达的指令。
    if (command.after && local.clock?.runId === command.runId && !chain.includes(command) &&
        (local.clock.version === command.version || local.clock.commandKey && !incoming.some(c => c.key === command.after))) continue
    await store.remove(command.key)
  }
  for (const key of notes.keys()) {
    if (key.startsWith(NOTE + binding.id + ".") && key !== noteKey(binding.id, local.clock?.runId ?? "")) {
      await store.remove(key)
    }
  }
  await clearIdleReservations(store, binding, personal, local.clock?.runId)
  return entries
}

// CloudKit 返回对象的键顺序不固定，以字段值判断是否需要上传。
function sameState(previous: DeviceState, local: DeviceState) {
  if (!validState(previous, DEVICE + local.id) || previous.name !== local.name ||
      !!previous.clock?.focus !== !!local.clock?.focus ||
      previous.clock?.countdownTotalMs !== local.clock?.countdownTotalMs ||
      previous.clock?.version !== local.clock?.version || previous.clock?.runId !== local.clock?.runId) return false
  return previous.progress.length === local.progress.length && local.progress.every((item, i) => {
    const old = previous.progress[i]
    return old.id === item.id && old.at === item.at && old.ms === item.ms
  })
}

export async function syncCloud(finishingRunId?: string) {
  const binding = cloudBinding()
  if (!binding) return
  let preflight: StopPreflight | undefined
  await enqueue(async () => {
    const store = new CloudSharedData(binding.storeId)
    const checkedAt = Date.now()
    // 编辑完成笔记时并行核实账户。预约失败仍可在提交时走完整选举。
    const verified = finishingRunId && checkPrivate(store, binding.account).then(() => true, () => false)
    const entries = await reconcile(store, binding)
    if (finishingRunId && entries && await verified && stillConnected(binding)) {
      const state = deviceState(binding.id)
      if (state.clock?.runId === finishingRunId && !state.clock.saving) {
        // 编辑期间可能有新操作尚未触发云端通知，复用提交时的列表检查原计时版本。
        preflight = await preflightStop(store, binding, finishingRunId, entries, checkedAt, latest =>
          queuedCommands(latest.filter(entry => personalEntry(entry, binding))).some(command => matches(command, state)))
          .catch(() => undefined)
      }
    }
  })
  return preflight
}

// 这里只发布本机结果，跨端操作由同步流程统一处理。
export async function publishCloudState() {
  const binding = cloudBinding()
  if (!binding) return
  try {
    await enqueue(async () => {
      if (!stillConnected(binding)) return
      const store = new CloudSharedData(binding.storeId)
      await flushReceipts(store, binding, true)
      if (!stillConnected(binding)) return
      const snapshot = loadControlSnapshot()
      if (snapshot?.note && (snapshot.phase === "running" || snapshot.phase === "paused")) {
        const key = noteKey(binding.id, snapshot.runId)
        if (!await store.get(key)) await store.put(key, { text: snapshot.note })
      }
      await store.put(DEVICE + binding.id, deviceState(binding.id))
      const current = loadControlSnapshot()
      if (current && (current.phase === "stopped" || current.phase === "cancelled")) {
        await store.remove(noteKey(binding.id, current.runId))
      }
    })
  } catch (error) {
    console.warn("[Calendar Pomodoro] iCloud 暂不可用，将在下次同步重试", error)
  }
}

export function watchCloud(binding: Binding, onUpdate: () => Promise<void>) {
  const store = new CloudSharedData(binding.storeId)
  let stopped = false
  let busy = false
  let again = false
  let lastRead = 0
  let timer: number | undefined
  async function poll(force: boolean) {
    if (stopped) return
    if (busy) { again = true; return }
    busy = true
    if (timer !== undefined) clearTimeout(timer)
    try {
      if (force || hasPendingReceipts(binding) || Date.now() - lastRead > 60000 || await store.refresh()) {
        await enqueue(async () => {
          if (!stopped && stillConnected(binding)) await reconcile(store, binding)
        })
        lastRead = Date.now()
        if (!stopped) await onUpdate()
      }
    } catch (error) {
      lastRead = 0
      console.warn("[Calendar Pomodoro] iCloud 同步失败", error)
    } finally {
      busy = false
      if (!stopped) {
        const peers = cloudPeers()
        const phase = loadControlSnapshot()?.phase
        const delay = again ? 100 : peers.some(p => p.pending) ? 2500 :
          phase === "running" || phase === "paused" || peers.some(p => p.clock) ? 5000 : 15000
        const repeat = again
        again = false
        timer = setTimeout(() => void poll(repeat), delay)
      }
    }
  }
  const refresh = () => { void poll(true) }
  let off: (() => void) | undefined
  try { off = store.onChange(refresh) }
  catch (error) { console.warn("[Calendar Pomodoro] iCloud 变化通知不可用，改为定时检查", error) }
  refresh()
  return {
    refresh,
    stop() {
      stopped = true
      off?.()
      if (timer !== undefined) clearTimeout(timer)
    },
  }
}
