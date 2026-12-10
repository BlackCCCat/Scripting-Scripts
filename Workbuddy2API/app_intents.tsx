import { AppIntentManager, AppIntentProtocol, LiveActivity, Script } from "scripting"
import { clearPendingStop, requestStopOnNextRun, serviceActivityRef } from "./local/serviceControl"
import { currentLanguage, translatorFor } from "./local/localization"

export const StopServiceIntent = AppIntentManager.register({
  name: "WorkBuddy2APIStopServiceV6",
  protocol: AppIntentProtocol.LiveActivityIntent,
  perform: async ({ runId }: { runId: string }) => {
    try {
      const ref = serviceActivityRef()
      const t = translatorFor(ref?.state.language ?? currentLanguage())
      if (!runId || !ref || ref.state.runId !== runId) throw new Error(t("这次 HTTP 服务已经结束"))

      // app_intents 是独立的 JS 环境，没有加载 live_activity.tsx，LiveActivity.from 会抛 not registered。
      requestStopOnNextRun(runId)
      const ended = await LiveActivity.endAllActivities({ scope: "currentScript", dismissTimeInterval: 0 })
      const state = await LiveActivity.getActivityState(ref.activityId)
      if (!ended && state !== "ended" && state !== "dismissed" && state !== null) {
        clearPendingStop(runId)
        throw new Error(t("实时活动结束失败"))
      }
      // The main script observes the ended/dismissed state, then stops HTTP and exits.
    } finally {
      // app_intents 环境在 perform 返回后不会自动销毁，显式退出该实例。
      try { Script.exit() } catch { }
    }
  },
})
