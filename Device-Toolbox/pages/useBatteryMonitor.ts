import { AppEvents, useEffect, useRef, useState } from "scripting";
import { describeError } from "../core/debug";
import { tr, isEnglish } from "../core/i18n";
import { shouldEndOnUnplug } from "../kit/batteryCard";
import { appendSample, type CurveSample } from "../kit/batteryCurve";
import { deviceHub } from "../kit/hub";
import { monitorBattery, readBattery, type BatteryReport } from "../kit/services";
import { acquireBatteryBackground, type BatteryBackground } from "../utils/keepalive";
import { BatteryLiveCard } from "./batteryLiveCard";

function useBatteryBackground(enabled: boolean) {
  const [state, setState] = useState<BatteryBackground | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let controller = new AbortController();
    let backgrounded = false;
    function acquire() {
      const { signal } = controller;
      setState(null);
      void acquireBatteryBackground(signal).then(result => {
        if (!signal.aborted) setState(result);
      });
    }
    function change(phase: string) {
      if (phase === "background") backgrounded = true;
      if (phase !== "active" || !backgrounded) return;
      backgrounded = false;
      controller.abort();
      controller = new AbortController();
      acquire();
    }
    acquire();
    AppEvents.scenePhase.addListener(change);
    return () => {
      AppEvents.scenePhase.removeListener(change);
      controller.abort();
    };
  }, [enabled]);
  return enabled ? state : null;
}

const BACKGROUND_KEY = "batteryBackground";
const CARD_KEY = "batteryLiveCard";

export function useBatteryMonitor() {
  const [report, setReport] = useState<BatteryReport | null>(null);
  const [samples, setSamples] = useState<CurveSample[]>([]);
  const [live, setLive] = useState(false);
  const [liveError, setLiveError] = useState("");
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [cardNote, setCardNote] = useState("");
  const [cardEnabled, setCardEnabled] = useState(() => Storage.get<boolean>(CARD_KEY) !== false);
  const [backgroundEnabled, setBackgroundEnabled] = useState(() => Storage.get<boolean>(BACKGROUND_KEY) !== false);
  const background = useBatteryBackground(live && backgroundEnabled);
  const run = useRef<AbortController | null>(null);
  const card = useRef<BatteryLiveCard | null>(null);
  const cardQueue = useRef(Promise.resolve());

  function stop() {
    run.current?.abort();
    run.current = null;
    setLive(false);
    setLoading(false);
  }

  async function start(continuous: boolean) {
    if (run.current) return;
    const controller = new AbortController();
    run.current = controller;
    const stopped = () => controller.signal.aborted;
    setLoading(true);
    setError("");
    setLiveError("");
    setCardNote("");
    let received = false;
    try {
      const session = await deviceHub.get(text => { if (!stopped()) setStatus(text); });
      if (stopped()) return;
      setStatus(tr("读取中…"));
      if (!continuous) {
        const snapshot = await readBattery(session);
        if (!stopped()) setReport(snapshot);
        return;
      }
      // The first sample is also the initial report. Hold just one diagnostics stream.
      await monitorBattery(session, next => {
        if (stopped()) return;
        setReport(next);
        setSamples(list => appendSample(list, next));
        if (!received) {
          received = true;
          setLoading(false);
          setLive(true);
        }
        if (shouldEndOnUnplug(card.current?.startedPluggedIn ?? false, next)) {
          setCardNote(tr("充电器已拔出，实时刷新和锁屏卡片已停止。"));
          stop();
        }
      }, stopped);
    } catch (failure) {
      if (stopped()) return;
      if (received) setLiveError(tr("实时刷新中断：{0}", describeError(failure)));
      else setError(describeError(failure));
    } finally {
      if (run.current === controller) stop();
    }
  }

  useEffect(() => {
    void start(true);
    return () => {
      run.current?.abort();
      run.current = null;
    };
  }, []);

  // Keep the Live Activity independent of chart sampling and location permission.
  useEffect(() => {
    if (!live || !cardEnabled) return;
    setCardNote("");
    return () => {
      const current = card.current;
      card.current = null;
      if (current) cardQueue.current = cardQueue.current.then(() => current.end());
    };
  }, [live, cardEnabled]);

  useEffect(() => {
    if (!live || !cardEnabled || !report) return;
    const current = card.current;
    if (current) {
      cardQueue.current = cardQueue.current.then(() => {
        if (current === card.current) return current.update(report);
      });
    } else {
      const next = new BatteryLiveCard();
      card.current = next;
      cardQueue.current = cardQueue.current.then(async () => {
        if (card.current !== next) return;
        const problem = await next.start(report);
        if (card.current === next && problem) setCardNote(problem);
      });
    }
  }, [live, cardEnabled, report]);

  const last = samples[samples.length - 1];
  return {
    report, samples, live, liveError, cardNote, background, cardEnabled, backgroundEnabled,
    updatedAt: last ? new Date(last.at).toLocaleTimeString(isEnglish() ? "en-US" : "zh-CN", { hour12: false }) : "",
    task: { data: report, error, status, loading, reload: () => start(true) },
    refresh: () => start(false),
    toggleLive() { if (live) stop(); else void start(true); },
    clearSamples() { setSamples([]); },
    changeCardEnabled(value: boolean) {
      setCardNote("");
      setCardEnabled(value);
      Storage.set(CARD_KEY, value);
    },
    changeBackgroundEnabled(value: boolean) {
      setBackgroundEnabled(value);
      Storage.set(BACKGROUND_KEY, value);
    },
  };
}
