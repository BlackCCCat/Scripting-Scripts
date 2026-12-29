import { AppIntentManager, AppIntentProtocol, Notification, Script } from "scripting";
import { registerPomodoroLiveActivity } from "./live_activity_ui";
import { publishCloudState, syncCloud } from "./utils/cloudSync";
import {
  controlWithoutMain, loadControlHandlerId, loadControlSnapshot, type LiveControlAction,
} from "./utils/liveActivityControls";

type Params = { runId: string };
type Reply = { ok: boolean; message: string | null };

async function dispatch(action: LiveControlAction, params: Params, requestedAt: number): Promise<void> {
  const handlerId = loadControlHandlerId();
  if (handlerId) {
    try {
      const result = await ScriptSession.request<Reply>(handlerId, { action, runId: params.runId, requestedAt }, {
        timeout: action === "stop" ? 30000 : 5000,
      });
      if (!result.ok) throw new Error(result.message ?? "主脚本操作失败");
      console.log(`[Calendar Pomodoro][Intent] ${action}:main`);
      return;
    } catch (error: any) {
      const code = String(error?.code ?? "");
      if (code.includes("TIMEOUT")) {
        const snapshot = loadControlSnapshot();
        // 超时不撤销已接收的操作；停止不能在 Intent 中重放日历写入。
        if (snapshot?.runId === params.runId &&
            ((action === "stop" && snapshot.phase === "stopped") ||
             (action === "cancel" && snapshot.phase === "cancelled") ||
             (action === "pause" && snapshot.phase === "paused") ||
             (action === "resume" && snapshot.phase === "running"))) return;
        if (action === "stop") throw error;
      }
      if (!/(NOT_FOUND|CLOSED|UNAVAILABLE|TIMEOUT)/.test(code)) throw error;
      console.warn(`[Calendar Pomodoro][Intent] ${action}:fallback`, code);
    }
  }
  // 独立 Intent 不执行 live_activity.tsx；注册失败也不能阻断日历保存。
  try { registerPomodoroLiveActivity(pomodoroControlIntents); }
  catch (error) { console.warn("[Calendar Pomodoro][Intent] 实时活动注册失败", error); }
  await controlWithoutMain(action, params.runId, requestedAt);
  console.log(`[Calendar Pomodoro][Intent] ${action}:direct`);
}

const register = (name: string, action: LiveControlAction) => AppIntentManager.register<Params>({
  name,
  protocol: AppIntentProtocol.LiveActivityIntent,
  perform: async params => {
    try {
      console.log(`[Calendar Pomodoro][Intent] ${action}:begin`, params.runId);
      const requestedAt = Date.now();
      if (action === "stop") {
        // 主页面可能不在运行，锁屏停止也要先处理其他设备提交的分段和保存回执。
        await syncCloud();
      }
      await dispatch(action, params, requestedAt);
      await publishCloudState();
    } catch (error) {
      console.error(`[Calendar Pomodoro] 实时活动 ${action} 失败`, error);
      const reason = error instanceof Error ? error.message : String(error);
      await Notification.schedule({
        title: "日历番茄钟实时活动操作失败",
        body: reason.slice(0, 100),
      }).catch(() => false);
    } finally {
      // 只退出按钮启动的实例；主脚本的会话保持不变。
      if (Script.env === "app_intents") Script.exit();
    }
  },
});

export const PausePomodoroIntent = register("CalendarPomodoroPause", "pause");
export const ResumePomodoroIntent = register("CalendarPomodoroResume", "resume");
export const StopPomodoroIntent = register("CalendarPomodoroStop", "stop");
export const CancelPomodoroIntent = register("CalendarPomodoroCancel", "cancel");

export const pomodoroControlIntents = {
  pause: PausePomodoroIntent,
  resume: ResumePomodoroIntent,
  stop: StopPomodoroIntent,
  cancel: CancelPomodoroIntent,
};
