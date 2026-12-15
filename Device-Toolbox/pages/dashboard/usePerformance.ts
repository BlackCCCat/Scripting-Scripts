import { AppEvents, useEffect, useRef, useState } from "scripting";
import { debugLog, describeError } from "../../core/debug";
import { deviceHub } from "../../kit/hub";
import type { DeviceSession } from "../../kit/session";
import { prepareSdk } from "../../sdk/runtime";
import type { SampleHistory } from "../../sdk/remote/sampleHistory";
import { observePerformance } from "../../sdk/remote/sysmon";

const DASHBOARD_POINTS = 24;
const empty = { cpu: [] as number[], peaks: [] as number[], name: "" };

export function usePerformance(owner: DeviceSession | null, selected: boolean, visible: boolean) {
  const latest = useRef(empty);
  const showing = useRef(visible);
  const [foreground, setForeground] = useState(true);
  const [history, setHistory] = useState(empty);
  const [status, setStatus] = useState<"waiting" | "installing" | "failed">("waiting");
  const available = owner?.services.has("com.apple.instruments.dtservicehub") ?? false;

  useEffect(() => {
    const change = (phase: string) => {
      if (phase === "background" || phase === "active") setForeground(phase === "active");
    };
    AppEvents.scenePhase.addListener(change);
    return () => AppEvents.scenePhase.removeListener(change);
  }, []);

  // Navigation only changes rendering. Keep collecting into a small rolling
  // buffer while another tool covers the dashboard.
  useEffect(() => {
    showing.current = visible;
    if (visible) setHistory(latest.current);
  }, [visible]);

  useEffect(() => {
    latest.current = empty;
    setHistory(empty);
  }, [owner]);

  useEffect(() => {
    setStatus("waiting");
    if (!owner || !selected || !available || !foreground) return;
    const controller = new AbortController();
    const { signal } = controller;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let lastSeries: SampleHistory | undefined;
    const current = () => !signal.aborted && owner === deviceHub.current;

    const subscribe = async () => {
      if (!current()) return;
      try {
        await observePerformance(owner, {
          signal,
          onSample(_, series) {
            // Replaying a cached sample after a failure is not a successful new read.
            if (!current() || series === lastSeries) return;
            const previous = lastSeries;
            lastSeries = series;
            failures = 0;
            // A memory-only frame leaves both dashboard series unchanged.
            const { cpu, peaks } = series;
            const name = series.latest?.processes[0]?.name ?? "";
            const last = latest.current;
            if (cpu === previous?.cpu && peaks === previous?.peaks && name === last.name) return;
            latest.current = {
              cpu: cpu === previous?.cpu ? last.cpu : cpu.slice(-DASHBOARD_POINTS).map(point => point.value),
              peaks: peaks === previous?.peaks ? last.peaks : peaks.slice(-DASHBOARD_POINTS).map(point => point.value),
              name,
            };
            if (showing.current) setHistory(latest.current);
          },
        });
      } catch (error) {
        if (!current()) return;
        debugLog("dashboard", "sysmon", describeError(error));
        if (++failures <= 3) retry = setTimeout(subscribe, failures * 1000);
        else setStatus("failed");
      }
    };

    void prepareSdk(() => { if (current()) setStatus("installing"); }).then(() => {
      if (!current()) return;
      setStatus("waiting");
      return subscribe();
    }).catch(error => {
      if (!current()) return;
      debugLog("dashboard", "sdk", describeError(error));
      setStatus("failed");
    });
    return () => {
      if (retry !== undefined) clearTimeout(retry);
      controller.abort();
    };
  }, [selected, available, foreground, owner]);

  return { history: owner && status !== "failed" ? history : empty, available, status };
}
