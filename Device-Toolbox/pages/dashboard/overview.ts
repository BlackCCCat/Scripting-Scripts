import { refreshLanguage } from "../../core/language";
import { AppEvents, LiveActivity, Script, useEffect, useRef, useState } from "scripting";
import { describeError } from "../../core/debug";
import { installHint, LoopbackMissingError } from "../../kit/loopback";
import { deviceHub } from "../../kit/hub";
import { watchLink, type LinkKind } from "../../kit/network";
import { readBattery, readStorage } from "../../kit/services";
import type { DeviceSession } from "../../kit/session";

type Summary = {
  session: DeviceSession;
  storage: Awaited<ReturnType<typeof readStorage>>;
  health: number | null;
  cycles: number | null;
};

export function useOverview() {
  const [session, setSession] = useState(() => deviceHub.current);
  const [pending, setPending] = useState<boolean | null>(null);
  const [progress, setProgress] = useState("");
  const [failure, setFailure] = useState<unknown>(null);
  const [link, setLink] = useState<LinkKind>("unknown");
  const [visible, setVisible] = useState(false);
  const [selected, setSelected] = useState(true);
  const [summary, setSummary] = useState<Summary | null>(null);
  const reading = useRef<{ session: DeviceSession; task: Promise<void> } | null>(null);
  const active = visible && selected;

  useEffect(() => {
    void LiveActivity.endAllActivities({ dismissTimeInterval: 0 }).catch(() => undefined);
    const unsubscribe = deviceHub.subscribe(connected => {
      setSession(deviceHub.current);
      if (connected) setFailure(null);
      else {
        reading.current = null;
        setSummary(null);
      }
    });
    const onPhase = (phase: string) => { if (phase === "active") refreshLanguage(); };
    AppEvents.scenePhase.addListener(onPhase);
    const stop = Script.env === "home_screen" ? Script.onHomeTabEvent(event => {
      if (event === "selected") {
        refreshLanguage();
        setSelected(true);
        void deviceHub.refresh();
      } else if (event === "deselected") setSelected(false);
    }) : undefined;
    return () => {
      AppEvents.scenePhase.removeListener(onPhase);
      stop?.();
      unsubscribe();
      reading.current = null;
    };
  }, []);

  useEffect(() => {
    if (active) return watchLink(setLink);
  }, [active]);

  async function reload() {
    if (!session || deviceHub.current !== session || !active) return;
    if (reading.current?.session === session) return reading.current.task;
    const task = Promise.allSettled([readStorage(session), readBattery(session)]).then(([disk, battery]) => {
      if (deviceHub.current !== session || reading.current?.task !== task) return;
      const report = battery.status === "fulfilled" ? battery.value : null;
      setSummary({
        session,
        storage: disk.status === "fulfilled" ? disk.value : null,
        health: report?.healthPercent ?? null,
        cycles: report?.cycleCount ?? null,
      });
      reading.current = null;
    });
    reading.current = { session, task };
    return task;
  }

  useEffect(() => {
    if (active && session && summary?.session !== session) void reload();
  }, [active, session]);

  async function changeConnection(enabled: boolean) {
    if (pending !== null || enabled === deviceHub.connected) return;
    setPending(enabled);
    setFailure(null);
    try {
      if (enabled) await deviceHub.get(setProgress);
      else await deviceHub.disconnect();
    } catch (error) {
      setFailure(error);
    } finally {
      setProgress("");
      setPending(null);
    }
  }

  const error = failure instanceof LoopbackMissingError ? installHint()
    : failure instanceof Error ? failure.message : failure == null ? "" : describeError(failure);
  return {
    active, selected, setVisible, connected: !!session, pending, progress, link, error, changeConnection,
    session,
    summary: summary?.session === session ? summary : null,
    async refresh() {
      await deviceHub.refresh();
      await reload();
    },
  };
}

export type Overview = ReturnType<typeof useOverview>;
