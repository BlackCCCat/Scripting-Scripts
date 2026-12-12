import { AppEvents, Script, type ScenePhase } from "scripting"

// 脚本最小化和 App 进入后台是两个独立状态。仅暂停界面轮询，不影响服务定时器。
export function foregroundInterval(refresh: () => void, ms: number) {
  let background = false
  let timer: ReturnType<typeof setInterval> | undefined
  const pause = () => {
    if (timer !== undefined) clearInterval(timer)
    timer = undefined
  }
  const resume = () => {
    if (!background && !Script.isMinimized()) timer ??= setInterval(refresh, ms)
  }
  const phaseChanged = (phase: ScenePhase) => {
    if (phase === "background") { background = true; pause() }
    if (phase === "active") { background = false; resume() }
  }
  AppEvents.scenePhase.addListener(phaseChanged)
  const offMinimize = Script.onMinimize(pause)
  const offResume = Script.onResume(resume)
  resume()
  return () => {
    pause()
    offMinimize()
    offResume()
    AppEvents.scenePhase.removeListener(phaseChanged)
  }
}
