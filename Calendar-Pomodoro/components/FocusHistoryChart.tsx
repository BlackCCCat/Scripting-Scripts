import {
  BarChart,
  Chart,
  HStack,
  Spacer,
  Text,
  useEffect,
  useMemo,
  useState,
  VStack,
} from "scripting";
import type { Task } from "../types";
import { loadTaskEventsInRange } from "../utils/taskCalendarEvents";

const WEEKDAY_SHORT = ["日", "一", "二", "三", "四", "五", "六"];

function formatTotal(ms: number): string {
  const minutes = Math.round(ms / 60000);
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours}小时${minutes % 60}分` : `${minutes}分钟`;
}

export function useFocusHistory(task: Task | null) {
  const todayKey = new Date().toDateString();
  const days = useMemo(() => {
    const today = new Date();
    return Array.from(
      { length: 7 },
      (_, index) =>
        new Date(
          today.getFullYear(),
          today.getMonth(),
          today.getDate() - 6 + index,
        ),
    );
  }, [todayKey]);
  const key = task ? JSON.stringify([task.id, task.name, task.calendarId, todayKey]) : null;
  const [result, setResult] = useState<{ key: string; dailyMs: number[] | null } | null>(null);

  // 只在任务或自然日变化时读日历，不跟随计时器的每秒刷新查询。
  useEffect(() => {
    if (!key || !task) return;
    const currentTask = task;
    const requestKey = key;
    let cancelled = false;
    const timeout = setTimeout(() => {
      if (!cancelled) setResult({ key: requestKey, dailyMs: null });
    }, 5000);

    async function load() {
      try {
        const rangeEnd = new Date(
          days[6].getFullYear(),
          days[6].getMonth(),
          days[6].getDate() + 1,
        );
        const events = await loadTaskEventsInRange(
          currentTask,
          days[0],
          rangeEnd,
        );
        const nowMs = Date.now();
        const boundaries = [
          ...days.map((day) => day.getTime()),
          rangeEnd.getTime(),
        ];
        const totals = Array<number>(7).fill(0);

        // 跨午夜的记录按实际重叠时长分配到各个自然日。
        for (const event of events) {
          const startMs = event.startDate.getTime();
          const endMs = event.endDate.getTime();
          if (
            !Number.isFinite(startMs) || !Number.isFinite(endMs) ||
            endMs > nowMs
          ) continue;
          for (let index = 0; index < 7; index += 1) {
            totals[index] += Math.max(
              0,
              Math.min(endMs, boundaries[index + 1]) -
                Math.max(startMs, boundaries[index]),
            );
          }
        }
        if (!cancelled) setResult({ key: requestKey, dailyMs: totals });
      } catch (error) {
        console.warn("[Calendar Pomodoro] focus history unavailable", error);
        if (!cancelled) setResult({ key: requestKey, dailyMs: null });
      } finally {
        clearTimeout(timeout);
      }
    }

    void load();
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [key]);

  const current = result?.key === key ? result : null;
  return { days, dailyMs: current?.dailyMs ?? null, loadFailed: current !== null && current.dailyMs === null };
}

export function FocusHistoryChart(props: {
  history: ReturnType<typeof useFocusHistory>;
  tint: string;
  compact: boolean;
}) {
  const { days, dailyMs, loadFailed } = props.history;

  const totalMs = dailyMs?.reduce((sum, value) => sum + value, 0) ?? 0;
  const chartHeight = props.compact ? 56 : 92;
  const marks = useMemo(() =>
    (dailyMs ?? []).map((duration, index) => ({
      label: index === 6 ? "今" : WEEKDAY_SHORT[days[index].getDay()],
      value: duration / 60000,
      foregroundStyle: props.tint as any,
      opacity: index === 6 ? 1 : 0.62,
      cornerRadius: 3,
    })), [dailyMs, days, props.tint]);

  return (
    <VStack spacing={8} frame={{ maxWidth: "infinity" }}>
      <HStack frame={{ maxWidth: "infinity" }}>
        <Text
          font="caption"
          fontWeight="semibold"
          foregroundStyle="secondaryLabel"
        >
          最近 7 天
        </Text>
        <Spacer />
        {totalMs > 0
          ? (
            <Text
              font="caption"
              foregroundStyle={props.tint as any}
              lineLimit={1}
              monospacedDigit
            >
              {formatTotal(totalMs)}
            </Text>
          )
          : null}
      </HStack>
      {dailyMs && totalMs > 0
        ? (
          <Chart
            frame={{ height: chartHeight }}
            chartLegend="hidden"
            chartXAxis="visible"
            chartYAxis="hidden"
          >
            <BarChart marks={marks} />
          </Chart>
        )
        : (
          <VStack
            frame={{
              height: chartHeight,
              alignment: "center",
            }}
          >
            <Text font="caption" foregroundStyle="secondaryLabel">
              {loadFailed
                ? "暂时无法读取历史记录"
                : dailyMs
                ? "最近 7 天暂无历史记录"
                : "正在读取日历记录…"}
            </Text>
          </VStack>
        )}
    </VStack>
  );
}
