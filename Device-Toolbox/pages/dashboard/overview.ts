import { refreshLanguage } from "../../core/language";
import { LiveActivity, Script, useEffect, useRef, useState } from "scripting";
import { describeError } from "../../core/debug";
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
  const [error, setError] = useState("");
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
      if (connected) setError("");
      else {
        reading.current = null;
        setSummary(null);
      }
    });
    const stop = Script.env === "home_screen" ? Script.onHomeTabEvent(event => {
      if (event === "selected") {
        refreshLanguage();
        setSelected(true);
        void deviceHub.refresh();
      } else if (event === "deselected") setSelected(false);
    }) : undefined;
    return () => {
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
    setError("");
    try {
      if (enabled) await deviceHub.get(setProgress);
      else await deviceHub.disconnect();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : describeError(failure));
    } finally {
      setProgress("");
      setPending(null);
    }
  }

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
