import {
  Button, HStack, Section, Spacer, Text, Toggle, useEffect, useRef, useState,
} from "scripting"
import {
  chooseCloudStore, cloudBinding, cloudPeers, cloudRevision, disableCloud, observeCloudCache,
  sendCloudAction, syncCloud, type CloudTimer,
} from "../utils/cloudSync"
import type { LiveControlAction } from "../utils/liveActivityControls"
import type { Task } from "../types"

// 不同窗口共享本机缓存；网络监听只挂在计时主页，设置页不再启动一个监听器。
export function useCloudPeers() {
  const read = () => ({ binding: cloudBinding(), list: cloudPeers(), revision: cloudRevision() })
  const [state, setState] = useState(read)
  useEffect(() => {
    const update = () => setState(read())
    const off = observeCloudCache(update)
    let timer: number | undefined
    function check() {
      if (state.revision !== cloudRevision()) update()
      else timer = setTimeout(check, state.binding ? 2000 : 5000)
    }
    check()
    return () => {
      off()
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [state.revision])
  return state
}

function showError(error: any) {
  const message = error?.code === "NO_UI_CONTEXT" ? "请在 Scripting 主应用的脚本窗口选择数据源。" :
    error?.code === "ICLOUD_UNAVAILABLE" ? "请确认当前设备已登录 iCloud。" :
    String(error?.message ?? error)
  return Dialog.alert({ title: "未能同步", message })
}

export function CloudSyncSection(props: { refreshProgress: () => Promise<void> }) {
  const { binding } = useCloudPeers()
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState("")

  async function perform(action: () => Promise<string>) {
    setBusy(true)
    setStatus("")
    try { setStatus(await action()) }
    catch (error) { await showError(error) }
    finally { setBusy(false) }
  }

  return (
    <Section header={<Text>多设备同步</Text>} footer={
      <Text>两端使用同一 iCloud 账户，选择同一个未共享的数据源。计时、笔记和任务进度会同步，由点击停止的设备保存到日历。</Text>
    }>
      <Toggle title="iCloud 多设备同步" toggleStyle="switch" value={!!binding} disabled={busy}
        onChanged={value => perform(async () => {
          if (!value) { await disableCloud(); return "" }
          return await chooseCloudStore() ? "同步已开启" : ""
        })} />
      {binding && <HStack>
        <Text>数据源</Text>
        <Spacer />
        <Text foregroundStyle="secondaryLabel" lineLimit={1}>{binding.name}</Text>
      </HStack>}
      {binding && <Button title="立即同步" systemImage="arrow.triangle.2.circlepath" disabled={busy}
        action={() => perform(async () => {
          await props.refreshProgress()
          await syncCloud()
          return "同步完成"
        })} />}
      {(busy || !!status) && <Text font="caption" foregroundStyle="secondaryLabel">{busy ? "正在处理…" : status}</Text>}
    </Section>
  )
}

function timerKey(peer: CloudTimer) {
  return peer.id + ":" + peer.clock.runId
}

// 只在收到新会话时自动进入一次。返回首页后，暂停、继续及进度刷新不会反复推入页面。
export function useCloudFocus(devices: ReturnType<typeof useCloudPeers>, localActive: boolean, canPresent: boolean, tasks: Task[]) {
  const timers = devices.binding ? devices.list.filter((p): p is CloudTimer =>
    p.clock !== null && p.pending !== "cancel" && p.pending !== "stop") : []
  const [visibleKey, setVisibleKey] = useState<string | null>(null)
  const [preferredKey, setPreferredKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const opened = useRef<string | null>(null)
  const visible = timers.find(timer => timerKey(timer) === visibleKey)
  const visibleTask = visible ? tasks.find(task => task.id === visible.clock.taskId) : undefined
  const primary = localActive || preferredKey === "local" ? undefined :
    timers.find(timer => timerKey(timer) === preferredKey) ?? timers[0]
  const primaryKey = primary ? timerKey(primary) : null

  useEffect(() => {
    if (!timers.length) {
      opened.current = null
      setPreferredKey(null)
    }
    if (!visible && visibleKey) setVisibleKey(null)
    if (canPresent && primaryKey && !visible && primaryKey !== opened.current) {
      opened.current = primaryKey
      setVisibleKey(primaryKey)
    }
  }, [canPresent, primaryKey, visibleKey, !!visible, timers.length])

  function open(timer: CloudTimer) {
    const key = timerKey(timer)
    opened.current = key
    setPreferredKey(key)
    setVisibleKey(key)
  }

  const disabled = busy || !!visible?.clock.saving
  async function send(action: LiveControlAction) {
    if (!visible || disabled) return
    try {
      if (action === "cancel") {
        setBusy(true)
        if (!await Dialog.confirm({ message: "取消本次计时？本次记录和笔记将不会保存。" })) return
      }
      const request = sendCloudAction(visible, action, visibleTask)
      if (action === "cancel" || action === "stop") setVisibleKey(null)
      void request.catch(showError)
    } catch (error) { await showError(error) }
    finally { if (action === "cancel") setBusy(false) }
  }

  return {
    timers, primary, visible, visibleTask, open, disabled, send,
    close: () => setVisibleKey(null),
    selectLocal: () => { if (timers.length) setPreferredKey("local") },
  }
}
