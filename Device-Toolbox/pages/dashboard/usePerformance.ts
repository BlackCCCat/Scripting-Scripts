import { AppEvents, useEffect, useRef, useState } from "scripting";
import { debugLog, describeError } from "../../core/debug";
import { deviceHub } from "../../kit/hub";
import type { DeviceSession } from "../../kit/session";
import type { SystemSample } from "../../kit/sysmon";
import { prepareSdk } from "../../sdk/runtime";
import { observePerformance } from "../../sdk/remote/sysmon";

const HISTORY_LIMIT = 24;
const empty = { cpu: [] as number[], peaks: [] as number[], name: "" };

function append(values: number[], value: number | null | undefined) {
  return value == null || !Number.isFinite(value) || value < 0 ? values : [...values, value].slice(-HISTORY_LIMIT);
}

// The device may send CPU and process rows in separate messages. Keep each
// series independent and discard the full process table after each sample.
function update(previous: typeof empty, sample: SystemSample) {
  const top = sample.processes[0];
  const cpu = append(previous.cpu, sample.cpuPercent);
  const peaks = append(previous.peaks, top?.cpuPercent);
  if (cpu === previous.cpu && peaks === previous.peaks) return previous;
  return { cpu, peaks, name: peaks === previous.peaks ? previous.name : top.name };
}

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
    const current = () => !signal.aborted && owner === deviceHub.current;

    const subscribe = async () => {
      if (!current()) return;
      try {
        await observePerformance(owner, {
          signal,
          onSample(sample) {
            if (!current()) return;
            failures = 0;
            latest.current = update(latest.current, sample);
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
