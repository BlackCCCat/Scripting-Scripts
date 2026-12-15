import { pageSurface, toolbarIcon } from "./appearance";
import { tr, isEnglish } from "../core/i18n";
// 电池健康：循环次数、设计 / 满充容量、温度、实时功率。系统设置里只给一个百分比。

import {
  AreaChart,
  Button,
  Chart,
  HStack,
  Image,
  LineChart,
  List,
  NavigationLink,
  Picker,
  Section,
  Spacer,
  Text,
  Toggle,
  VStack,
  useEffect,
  useRef,
  useState,
  type Color,
} from "scripting";
import {
  METRIC_INFO,
  availableMetrics,
  appendSample,
  curveMarks,
  curveSummary,
  formatMetric,
  formatSpan,
  type CurveMetric,
  type CurveSample,
} from "../kit/batteryCurve";
import { debugLog, describeError } from "../core/debug";
import { deviceHub } from "../kit/hub";
import { monitorBattery, readBattery, type BatteryReport } from "../kit/services";
import { RawListPage } from "./RawListPage";
import { RawRow, TaskStateSection, ValueRow, useDeviceTask } from "./common";
import { shouldEndOnUnplug } from "../kit/batteryCard";
import { releaseKeepAlive, retainKeepAlive } from "../utils/keepalive";
import { BatteryGauge, BatteryReadings } from "./BatteryGauge";
import { BatteryLiveCard } from "./batteryLiveCard";

/** 实时模式的刷新间隔。每次是一条 IORegistry 查询，连接一直复用。 */
const LIVE_INTERVAL_MS = 2000;
const CARD_ENABLED_KEY = "batteryLiveCard";

const METRIC_COLOR: Record<CurveMetric, { line: Color; fill: Color }> = {
  power: { line: "#18BC8B", fill: "rgba(24,188,139,0.30)" },
  current: { line: "systemBlue", fill: "rgba(10,132,255,0.25)" },
  temperature: { line: "systemOrange", fill: "rgba(255,159,10,0.25)" },
  charge: { line: "systemTeal", fill: "rgba(48,176,199,0.25)" },
};

function chargeState(report: BatteryReport): string | null {
  if (report.fullyCharged) return tr("已充满");
  if (report.isCharging) return tr("充电中");
  if (report.externalConnected) return tr("已接电源，未充电");
  if (report.isCharging === false) return tr("使用电池");
  return null;
}

function powerText(report: BatteryReport): string | null {
  if (report.powerW === null) return null;
  if (report.powerW === 0) return "0 W";
  return `${Math.abs(report.powerW).toFixed(1)} W（${report.powerW > 0 ? tr("充入") : tr("放出")}）`;
}

function chargerText(report: BatteryReport): string | null {
  const charger = report.charger;
  /*
    没接电源时设备也会给 AdapterDetails，内容是「0 W · batt」——那不是充电器，
    是电池自己。只有真的接着电源、并且报了功率时才显示这一行。
  */
  if (!charger || report.externalConnected !== true) return null;
  if (!charger.watts && !charger.isWireless) return null;
  const parts = [
    charger.watts !== null ? `${charger.watts} W` : null,
    charger.isWireless ? tr("无线") : null,
    charger.name,
  ].filter((part): part is string => !!part);
  return parts.join(" · ");
}

function rows(report: BatteryReport): [string, string][] {
  const list: [string, string | null][] = [
    [tr("循环次数"), report.cycleCount !== null ? tr("{0} 次", report.cycleCount) : null],
    [tr("设计容量"), report.designCapacity !== null ? `${report.designCapacity} mAh` : null],
    // 标称和原始两个满充值都有时分开列，看得出健康度用的是哪个
    ...(report.nominalChargeCapacity !== null && report.rawMaxCapacity !== null
      ? ([
          [tr("满充容量（标称）"), `${report.nominalChargeCapacity} mAh`],
          [tr("满充容量（原始）"), `${report.rawMaxCapacity} mAh`],
        ] as [string, string][])
      : ([[tr("当前满充容量"), report.fullChargeCapacity !== null ? `${report.fullChargeCapacity} mAh` : null]] as [string, string | null][])),
    // 叫「剩余容量」不叫「剩余电量」：和下面的百分比不是一回事，系统显示的电量会预留余量
    [tr("剩余容量"), report.remainingCapacity !== null ? `${report.remainingCapacity} mAh` : null],
    [tr("当前电量"), report.chargePercent !== null ? `${report.chargePercent}%` : null],
    [tr("状态"), chargeState(report)],
    [tr("功率"), powerText(report)],
    [tr("电压"), report.voltageV !== null ? `${report.voltageV.toFixed(3)} V` : null],
    [tr("电流"), report.amperageMA !== null ? `${report.amperageMA} mA` : null],
    // 有的系统不给电池温度（见 parseBattery），明说出来，别让这一行凭空消失像是漏了
    [tr("温度"), report.temperatureC !== null ? `${report.temperatureC.toFixed(1)} °C` : tr("设备未提供")],
    [tr("充电器"), chargerText(report)],
    [tr("电池序列号"), report.serial],
  ];
  return list.filter((entry): entry is [string, string] => entry[1] !== null);
}

export function BatteryPage() {
  const task = useDeviceTask((session) => readBattery(session));
  const [liveReport, setLiveReport] = useState<BatteryReport | null>(null);
  const [live, setLive] = useState(false);
  const [liveError, setLiveError] = useState("");
  const [updatedAt, setUpdatedAt] = useState("");
  /** 充电曲线的点。停掉实时之后留着看，离开页面才清。 */
  const [samples, setSamples] = useState<CurveSample[]>([]);
  const [metric, setMetric] = useState<CurveMetric>("power");
  /** 实时刷新时要不要开锁屏 / 灵动岛卡片。默认开，记住用户的选择。 */
  const [cardEnabled, setCardEnabled] = useState(() => Storage.get<boolean>(CARD_ENABLED_KEY) !== false);
  const [cardNote, setCardNote] = useState("");
  /** 实时循环读这个 ref 决定要不要停——循环跨很多次渲染，读 state 只会拿到开始那一刻的值。 */
  const liveRef = useRef(false);

  // 离开页面时停掉实时循环，别让它在后台一直占着连接
  useEffect(() => {
    return () => {
      liveRef.current = false;
    };
  }, []);

  async function startLive() {
    if (liveRef.current) return;
    liveRef.current = true;
    setLive(true);
    setLiveError("");
    setCardNote("");
    const card = cardEnabled ? new BatteryLiveCard() : null;
    // 锁屏卡片要靠后台保活续命：在前台就申请，一直持有到停。
    // 不开卡片时只在页面里看，不申请，免得白耗电。
    if (card) {
      const kept = await retainKeepAlive("session").catch((error) => {
        debugLog("keepalive", "电池实时保活申请失败", describeError(error));
        return false;
      });
      if (!kept) setCardNote(tr("后台保活没申请到：切走或锁屏后，卡片可能几分钟就停在最后一个数。"));
    }
    let cardOpening: Promise<void> | null = null;
    try {
      const session = await deviceHub.get();
      await monitorBattery(
        session,
        (report) => {
          setLiveReport(report);
          setSamples((list) => appendSample(list, report));
          setUpdatedAt(new Date().toLocaleTimeString((isEnglish() ? "en-US" : "zh-CN"), { hour12: false }));
          if (!card) return;
          if (!cardOpening) {
            cardOpening = card.start(report).then((problem) => {
              if (problem) setCardNote(problem);
            });
            return;
          }
          void cardOpening.then(() => card.update(report));
          if (card.startedPluggedIn !== null && shouldEndOnUnplug(card.startedPluggedIn, report)) {
            liveRef.current = false;
            setCardNote(tr("充电器已拔出，实时刷新和锁屏卡片已停止。"));
          }
        },
        () => !liveRef.current,
        LIVE_INTERVAL_MS,
      );
    } catch (error) {
      setLiveError(tr("实时刷新中断：{0}", describeError(error)));
    } finally {
      liveRef.current = false;
      setLive(false);
      await cardOpening;
      if (card) {
        await card.end();
        await releaseKeepAlive("session");
      }
    }
  }

  function changeCardEnabled(value: boolean) {
    setCardEnabled(value);
    Storage.set(CARD_ENABLED_KEY, value);
  }

  function toggleLive() {
    if (liveRef.current) liveRef.current = false;
    else void startLive();
  }

  const report = liveReport ?? task.data;
  const health = report?.healthPercent ?? null;
  const metrics = availableMetrics(samples, report?.temperatureC ?? null);
  // 选着「温度」但设备不给温度时退回功率
  const shownMetric = metrics.includes(metric) ? metric : "power";
  const marks = curveMarks(samples, shownMetric);
  const summary = curveSummary(samples, shownMetric);
  const tint = METRIC_COLOR[shownMetric];

  return (
    <List {...pageSurface()}
      navigationTitle={tr("电池健康")}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      refreshable={live ? undefined : async () => {
        setLiveReport(null);
        await task.reload();
      }}
      toolbar={{
        topBarTrailing: (
          <Button
            {...toolbarIcon(live ? tr("停止实时") : tr("实时刷新"), live ? "stop.fill" : "play.fill")}
            disabled={!report || task.loading}
            action={toggleLive}
          />
        ),
      }}
    >
      <TaskStateSection task={task} />

      {report ? (
        <Section>
          <VStack alignment="leading" spacing={4}>
            <BatteryGauge report={report} />
            {health === null ? (
              <Text font="footnote" foregroundStyle="secondaryLabel">{tr("设备未提供计算健康度所需的数据。")}</Text>
            ) : health > 100 ? (
              <Text font="footnote" foregroundStyle="secondaryLabel">{tr("实测 {0}%，仪表最高显示 100%。", health)}</Text>
            ) : null}
          </VStack>
        </Section>
      ) : null}

      {report ? (
        <Section
          header={
            <HStack>
              <Text font="title3" fontWeight="bold" foregroundStyle="label">{tr("充电曲线")}</Text>
              <Spacer />
              {live ? (
                <HStack spacing={5}>
                  <Image systemName="circle.fill" font={8} foregroundStyle="systemGreen" />
                  <Text font="caption">{tr("实时刷新")}</Text>
                </HStack>
              ) : null}
            </HStack>
          }
          footer={
            <Text foregroundStyle={liveError ? "systemRed" : "secondaryLabel"}>
              {liveError || (summary
                ? tr("最低 {0} · 最高 {1}{2}", formatMetric(summary.min, shownMetric), formatMetric(summary.max, shownMetric), updatedAt ? ` · ${updatedAt}` : "")
                : tr("点右上角播放按钮开始记录，每 2 秒采样一次，最多保留一小时。"))}
            </Text>
          }
        >
          <VStack spacing={14} padding={{ vertical: 6 }}>
            <Picker
              title={tr("指标")}
              pickerStyle="segmented"
              value={shownMetric}
              onChanged={(value: string) => setMetric(value as CurveMetric)}
            >
              {metrics.map(key => (
                <Text key={key} tag={key}>{METRIC_INFO[key].title}</Text>
              ))}
            </Picker>
            {summary ? (
              <HStack>
                <Text font={28} fontWeight="bold" fontDesign="rounded" monospacedDigit>
                  {formatMetric(summary.latest, shownMetric)}
                </Text>
                <Spacer />
                <Text font="footnote" foregroundStyle="secondaryLabel">{formatSpan(summary.spanMs)}</Text>
              </HStack>
            ) : null}
            {marks.length >= 2 ? (
              <Chart frame={{ height: 170 }} chartXAxis={{ gridLine: false, valueLabel: true }}>
                <AreaChart marks={marks.map(mark => ({
                  ...mark, foregroundStyle: [tint.fill, "clear"],
                }))} />
                <LineChart marks={marks.map(mark => ({ ...mark, foregroundStyle: tint.line }))} />
              </Chart>
            ) : (
              <Text foregroundStyle="secondaryLabel" frame={{ minHeight: 62 }}>
                {live ? tr("正在采集数据…") : tr("暂无曲线")}
              </Text>
            )}
          </VStack>
        </Section>
      ) : null}

      {report ? (
        <Section>
          <BatteryReadings report={report} />
        </Section>
      ) : null}

      {report ? (
        <Section header={<Text>{tr("实时监测")}</Text>}>
          {samples.length > 0 && !live ? (
            <Button title={tr("清空曲线")} systemImage="trash" role="destructive" action={() => setSamples([])} />
          ) : null}
          <Toggle
            title={tr("实时刷新时显示锁屏 / 灵动岛卡片")}
            value={cardEnabled}
            onChanged={changeCardEnabled}
            disabled={live}
          />
          {cardNote ? (
            <Text font="footnote" foregroundStyle="systemOrange">
              {cardNote}
            </Text>
          ) : null}
        </Section>
      ) : null}

      {report ? (
        <Section
          header={<Text>{tr("电池详情")}</Text>}
          footer={
            <Text foregroundStyle="secondaryLabel">
              {report.healthSource === "system" ? tr("健康度取自系统最大容量。") :
                tr("健康度 = 满充容量 ÷ 设计容量{0}。", report.fullChargeSource ? tr("（满充取自{0}）", report.fullChargeSource) : "")}
              {report.healthSource === "computed" && report.systemHealthPercent !== null
                ? tr("系统最大容量为 {0}%，与实测值可能略有差异。", report.systemHealthPercent) : ""}
              {tr("点按数据行可复制。")}</Text>
          }
        >
          {rows(report).map(([label, value]) => (
            <ValueRow key={label} label={label} value={value} />
          ))}
        </Section>
      ) : null}

      {report && report.capacityFields.length > 0 ? (
        <Section
          header={<Text>{tr("容量相关字段")}</Text>}
          footer={
            <Text foregroundStyle="tertiaryLabel">
              {tr("健康度没算出来，这些是设备返回的、看起来和容量有关的字段。截图发给开发者就能照着补上。")}</Text>
          }
        >
          {report.capacityFields.map(([label, value]) => (
            <RawRow key={label} label={label} value={value} />
          ))}
        </Section>
      ) : null}

      {report ? (
        <Section>
          <NavigationLink destination={<RawListPage title={tr("原始电池数据")} rows={report.raw} />}>
            <Text>{tr("原始数据（{0} 项）", report.raw.length)}</Text>
          </NavigationLink>
        </Section>
      ) : null}
    </List>
  );
}
