import { AppEvents, Script } from "scripting";
import { debugLog, describeError } from "../core/debug";
import { retainKeepAlive, releaseKeepAlive, type KeepAliveMode } from "../utils/keepalive";
import { developerImage } from "./developerImage";
import { deviceHub, type Session } from "./hub";
import { IdleDeadline, loadIdleSettings, saveIdleSettings, type IdleSettings } from "./idle";
import { snapshot, subscribe } from "./python";
import type { PageCoordinator } from "./presentation";

const observers = new Set<() => void>();
let settings = loadIdleSettings();
let failed = false;
let requestedMode: KeepAliveMode | null = null;
let keeperRevision = 0;
let keeperJob = Promise.resolve();

export function idleState() { return { settings, failed }; }
export function observeIdle(listener: () => void) {
  observers.add(listener);
  return () => { observers.delete(listener); };
}
function notify() { for (const listener of observers) listener(); }

function requestKeeper(mode: KeepAliveMode | null, retry = false) {
  if (mode === requestedMode && !retry) return;
  requestedMode = mode;
  const revision = ++keeperRevision;
  if (failed) { failed = false; notify(); }
  keeperJob = (async () => {
    if (!mode) return releaseKeepAlive("tunnel");
    const ok = await retainKeepAlive("tunnel", mode).catch(error => {
      debugLog("keepalive", describeError(error));
      return false;
    });
    if (revision !== keeperRevision) return;
    failed = !ok;
    notify();
  })();
}

export function configureIdle(patch: Partial<IdleSettings>) {
  const next = { ...settings, ...patch };
  saveIdleSettings(next);
  settings = next;
  notify();
}

export function monitorTunnel(pages: PageCoordinator) {
  const home = Script.env === "home_screen";
  let tabVisible = home;
  let background = false;
  let minimized = Script.isMinimized?.() ?? false;
  let requests = 0;
  let work = 0;
  let activity = 0;
  const deadline = new IdleDeadline<Session>(session => { void finish(session); });

  function visible() {
    return !background && (home ? tabVisible : pages.visible && !minimized);
  }
  function occupied() {
    return work > 0 || snapshot().busy || developerImage.working || deviceHub.verifying;
  }
  function sync() {
    const session = deviceHub.current;
    requestKeeper(settings.keepAlive && session ? settings.keepAliveMode : null);
    const eligible = settings.enabled && !visible() && !occupied();
    deadline.update(eligible && session ? session : undefined, settings.minutes);
  }
  async function finish(session: Session) {
    if (!settings.enabled || deviceHub.current !== session || visible() || occupied()) return sync();
    if (requests || deviceHub.busy) return deadline.defer();
    const stamp = activity;
    debugLog("idle", "Idle timeout", settings.minutes, session.backend);
    try {
      // No new work can acquire the old session after disconnect is queued.
      if (!await deviceHub.disconnect(session.id)) return;
      await keeperJob;
      if (!home && settings.enabled && stamp === activity && !requests && !visible() &&
          !occupied() && !deviceHub.busy && !deviceHub.current) Script.exit();
    } catch (error) { debugLog("idle", describeError(error)); }
  }

  function foreground() {
    const saved = loadIdleSettings();
    if (saved.enabled !== settings.enabled || saved.minutes !== settings.minutes || saved.keepAlive !== settings.keepAlive ||
        saved.keepAliveMode !== settings.keepAliveMode) {
      settings = saved;
      notify();
    } else if (requestedMode) {
      requestKeeper(requestedMode, true);
    }
    sync();
  }
  function presentationChanged() {
    if (visible()) activity++;
    sync();
  }
  deviceHub.subscribe(sync);
  subscribe(sync);
  developerImage.subscribe(sync);
  observeIdle(sync);
  pages.onVisibilityChange = presentationChanged;
  Script.onMinimize?.(() => { minimized = true; sync(); });
  if (home) Script.onHomeTabEvent?.(event => {
    tabVisible = event !== "deselected";
    if (tabVisible) foreground();
    presentationChanged();
  });
  AppEvents?.scenePhase.addListener(phase => {
    if (phase === "background") { background = true; sync(); }
    if (phase === "active") {
      background = false;
      if (visible()) activity++;
      foreground();
    }
  });
  sync();
  return {
    resume() {
      activity++;
      minimized = false;
      foreground();
    },
    async serve<T>(message: ScriptSession.Value, handler: () => Promise<T>) {
      const command = message && typeof message === "object" && !Array.isArray(message) ? message.command : undefined;
      const passive = command === "status" || command === "developerImageStatus";
      requests++;
      if (!passive) { activity++; work++; sync(); }
      try { return await handler(); }
      finally {
        requests--;
        if (!passive) { work--; sync(); }
      }
    },
  };
}
