import { Script } from "scripting";
import { tr } from "../core/i18n";
import { debugMessage, describeError } from "../core/debug";

type AudioTask = "apps-icons" | "apps-sizes" | "home-icons" | "sysmon" | "events";
type Mode = "audio" | "location";
export type BatteryBackground = "active" | "unsupported" | "denied" | "unavailable";

// The host owns one request per script. Count independent tasks, including
// overlapping runs of the same page, and serialize mode switches and releases.
const users = { audio: 0, location: 0 };
let queue = Promise.resolve();

function serial<T>(action: () => Promise<T>): Promise<T> {
  const task = queue.then(action);
  queue = task.then(() => undefined, () => undefined);
  return task;
}

async function stop() {
  try {
    await BackgroundKeeper.stopKeepAlive();
  } catch (error) {
    debugMessage("keepalive", "释放失败 {0}", describeError(error));
  }
}

async function restoreAudio() {
  if (users.audio === 0) return;
  try {
    if (!await BackgroundKeeper.keepAlive()) debugMessage("keepalive", "恢复音频保活失败");
  } catch (error) {
    debugMessage("keepalive", "恢复音频保活失败 {0}", describeError(error));
  }
}

function release(mode: Mode) {
  return serial(async () => {
    if (!users[mode]) return;
    users[mode]--;
    if (users.location || (mode === "audio" && users.audio)) return;
    await stop();
    if (mode === "location") await restoreAudio();
  });
}

// No Location listener, coordinate reads or accuracy changes. When idle the
// host requests coarse (~3 km) location for this mode.
export async function acquireBatteryBackground(signal: AbortSignal): Promise<BatteryBackground> {
  if (typeof BackgroundKeeper === "undefined" || !BackgroundKeeper.getState) return "unsupported";
  try {
    if (!(await BackgroundKeeper.getState()).modeStates?.location) return "unsupported";
    if (signal.aborted) return "unavailable";
    const granted = await Script.requestAccess({
      location: tr("使用低精度定位，让电池监测在后台继续运行。"),
    });
    if (!granted.includes("location")) return "denied";
    return await serial(async () => {
      if (signal.aborted) return "unavailable";
      let started = false;
      try {
        started = await BackgroundKeeper.keepAlive("location");
        const state = await BackgroundKeeper.getState();
        if (started && state.activeModes.includes("location") && !signal.aborted) {
          users.location++;
          signal.addEventListener("abort", () => { void release("location"); });
          return "active";
        }
        debugMessage("keepalive", "定位保活未启动 {0}", state.modeStates.location.lastFailure ?? state.modeStates.location.status);
      } catch (error) {
        debugMessage("keepalive", "定位保活失败 {0}", describeError(error));
      }
      // A failed mode switch preserves the host's previous audio request.
      if (started && !users.location) {
        await stop();
        await restoreAudio();
      }
      return "unavailable";
    });
  } catch (error) {
    debugMessage("keepalive", "定位授权或状态查询失败 {0}", describeError(error));
    return "unavailable";
  }
}

export async function withKeepAlive<T>(owner: AudioTask, work: () => Promise<T>): Promise<T> {
  const kept = await serial(async () => {
    try {
      // An existing location request covers concurrent tasks. Do not switch
      // back to audio until the last battery monitor has stopped.
      if (!users.location && !await BackgroundKeeper.keepAlive()) return false;
      users.audio++;
      return true;
    } catch (error) {
      debugMessage("keepalive", "{0} 申请保活失败 {1}", owner, describeError(error));
      return false;
    }
  });
  try {
    return await work();
  } finally {
    if (kept) await release("audio");
  }
}
