// Scripting grants one request per script. Pairing can share the tunnel's
// resource, then return to its temporary mode if the tunnel disconnects first.
import { Script } from "scripting";
import { tx } from "../core/i18n";
import { debugLog, describeError } from "../core/debug";

type Owner = "pairing" | "tunnel";
export type KeepAliveMode = "location" | "audio";
const owners = new Map<Owner, KeepAliveMode>();
let held: KeepAliveMode | null = null;
let queue = Promise.resolve();

function serial<T>(action: () => Promise<T>): Promise<T> {
  const result = queue.then(action);
  queue = result.then(() => undefined, () => undefined);
  return result;
}

async function stop() {
  if (!held) return;
  try {
    await BackgroundKeeper.stopKeepAlive();
    held = null;
  } catch (error) { debugLog("keepalive", "stop", describeError(error)); }
}

async function apply(mode: KeepAliveMode | undefined, retry = false): Promise<boolean> {
  if (held === mode && !retry) return true;
  // A failed host mode switch keeps the old request. Release it first so
  // selecting audio cannot leave a location request running.
  if (held && held !== mode) await stop();
  if (!mode) return false;

  try {
    if (mode === "location") {
      // Older hosts only implement audio. Never start a regular location
      // stream: the keeper alone requests coarse (~3 km) accuracy.
      const state = await BackgroundKeeper.getState();
      const allowed = state.modeStates?.location && (await Script.requestAccess({
        location: tx("使用低精度定位，在后台保持配对或隧道连接。", "Use approximate location to keep pairing or the tunnel active in the background."),
      })).includes("location");
      if (!allowed) {
        await stop();
        return false;
      }
    }
    held = mode;
    const started = await BackgroundKeeper.keepAlive(mode);
    if (started && (mode === "audio" || (await BackgroundKeeper.getState()).activeModes.includes(mode))) {
      return true;
    }
  } catch (error) { debugLog("keepalive", mode, describeError(error)); }
  await stop();
  return false;
}

export function retainKeepAlive(owner: Owner, mode: KeepAliveMode = "audio"): Promise<boolean> {
  return serial(async () => {
    owners.set(owner, mode);
    const selected = owners.get("tunnel") ?? mode;
    const ok = await apply(selected, owner === "tunnel");
    debugLog("keepalive", owner, selected, ok);
    if (ok) return true;
    owners.delete(owner);
    // Pairing still needs to survive the switch to Settings if tunnel
    // location permission was denied.
    const pairing = owners.get("pairing");
    if (owner === "tunnel" && pairing) await apply(pairing);
    return false;
  });
}

export function releaseKeepAlive(owner: Owner) {
  return serial(async () => {
    owners.delete(owner);
    await apply(owners.get("tunnel") ?? owners.get("pairing"));
  });
}
