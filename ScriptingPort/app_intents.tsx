import { AppIntentManager, AppIntentProtocol } from "scripting"

export const RestoreLocationIntent = AppIntentManager.register({
  name: "ScriptingPortRestoreLocation",
  protocol: AppIntentProtocol.LiveActivityIntent,
  perform: async ({ token }: { token: string }) => {
    const { restoreFromActivity, showActivityRestoreFailure } = await import("./activityState")
    try {
      await restoreFromActivity(token)
    } catch (error) {
      console.warn("实时活动恢复定位失败", error)
      await showActivityRestoreFailure(token).catch(console.warn)
    }
  },
})
