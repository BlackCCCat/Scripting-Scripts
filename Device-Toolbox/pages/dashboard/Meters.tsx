import { tr } from "../../core/i18n";
import { Chart, HStack, Image, LineChart, Spacer, Text, VStack, useColorScheme, type Color } from "scripting";
import { formatBytes } from "../../kit/services";
import { BatteryPage } from "../BatteryPage";
import { RevealCanvas } from "../RevealCanvas";
import { PerformancePage, ProcessPage } from "../../sdk/ToolPage";
import type { DeviceSession } from "../../kit/session";
import { usePerformance } from "./usePerformance";
import { useLanguage } from "../useLanguage";
import { AppsPage } from "../AppsPage";
import { ZoomLink } from "./ZoomLink";
import type { Overview } from "./overview";

interface MeterProps {
  symbol: string;
  accent: Color;
  heading: string;
  value: string;
  unit?: string;
  track?: "battery" | "storage";
  fraction?: number;
  series?: number[];
  note: string;
}

function Sparkline({ values, accent }: { values: number[]; accent: Color }) {
  const upper = Math.max(10, Math.ceil(Math.max(0, ...values) / 10) * 10);
  return (
    <VStack frame={{ height: 34 }} allowsHitTesting={false} accessibilityHidden>
      {values.length > 1 ? (
        <Chart
          chartXAxis="hidden" chartYAxis="hidden" chartLegend="hidden"
          chartYScale={{ from: 0, to: upper }}
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        >
          <LineChart marks={values.map((value, index) => ({
            label: String(index), value, foregroundStyle: accent,
            lineStyle: { lineWidth: 2, lineJoin: "round" },
          }))} />
        </Chart>
      ) : null}
    </VStack>
  );
}

function Meter({ symbol, accent, heading, value, unit, track, fraction = 0, series, note }: MeterProps) {
  const dark = useColorScheme() === "dark";
  const battery = track === "battery";
  return (
    <VStack
      alignment="leading" spacing={7} frame={{ maxWidth: "infinity", alignment: "leading" }}
      padding={{ horizontal: 16, vertical: 15 }} background="secondarySystemGroupedBackground"
      clipShape={{ type: "rect", cornerRadius: 23 }}
    >
      <HStack spacing={6}>
        <Image systemName={symbol} foregroundStyle={accent} />
        <Text font="subheadline" fontWeight="medium" lineLimit={1} minScaleFactor={0.75}>{heading}</Text>
        <Spacer minLength={0} />
        <Image systemName="chevron.right" foregroundStyle="tertiaryLabel" font="caption2" fontWeight="bold" />
      </HStack>
      <HStack alignment="lastTextBaseline" spacing={2}>
        <Text font={track ? 32 : 25} fontDesign="rounded" fontWeight="bold" lineLimit={1} minScaleFactor={0.55}>{value}</Text>
        {unit ? <Text font="subheadline" fontWeight="semibold">{unit}</Text> : null}
      </HStack>
      {track ? (
        <VStack frame={{ height: 9 }}>
          <RevealCanvas
            key={fraction > 0 ? "ready" : "empty"}
            duration={fraction > 0 ? 0.6 : 0}
            draw={(ctx, { width, height }, progress) => {
              const track = dark ? "#363741" : "#E7EAF1";
              const paint = ctx.createLinearGradient(0, 0, width, 0);
              paint.addColorStop(0, battery ? "#0BBC88" : "#3177FF");
              paint.addColorStop(1, battery ? "#4CD964" : "#54C4FF");
              const amount = fraction * (1 - (1 - progress) ** 3);
              ctx.lineCap = "round";
              ctx.lineWidth = battery ? Math.min(4, width / 36) : 7;
              for (const filled of [false, true]) {
                if (filled && !amount) break;
                ctx.strokeStyle = filled ? paint : track;
                ctx.beginPath();
                if (battery) {
                  const count = filled ? Math.round(25 * amount) : 25;
                  for (let i = 0; i < count; i++) {
                    const x = width * (i + 0.5) / 25;
                    ctx.moveTo(x, 2);
                    ctx.lineTo(x, height - 2);
                  }
                } else {
                  ctx.moveTo(3.5, height / 2);
                  ctx.lineTo(3.5 + (width - 7) * (filled ? amount : 1), height / 2);
                }
                ctx.stroke();
              }
            }}
          />
        </VStack>
      ) : null}
      {series ? <Sparkline values={series} accent={accent} /> : null}
      <Text foregroundStyle="secondaryLabel" font="caption" lineLimit={1} minScaleFactor={0.78}>{note}</Text>
    </VStack>
  );
}

function LiveMeters({ owner, active, selected, namespace }: { owner: DeviceSession | null; active: boolean; selected: boolean; namespace: NamespaceID }) {
  useLanguage();
  const { history, available, status } = usePerformance(owner, selected, active);
  const { cpu, peaks, name } = history;
  const hint = !owner ? tr("连接后查看")
    : !available ? tr("无 DVT 服务")
    : status === "failed" ? tr("采样中断")
    : status === "installing" ? tr("正在安装 rsd-sdk…") : tr("等待采样");
  return (
    <HStack spacing={12}>
      <ZoomLink id="cpu" namespace={namespace} destination={<PerformancePage />} plain>
        <Meter symbol="waveform.path.ecg" accent="systemRed" heading={tr("实时性能")} series={cpu}
          value={cpu.length ? cpu[cpu.length - 1].toFixed(1) : "—"} unit={cpu.length ? "%" : ""}
          note={cpu.length ? tr("CPU 负载") : hint} />
      </ZoomLink>
      <ZoomLink id="process" namespace={namespace} destination={<ProcessPage />} plain>
        <Meter symbol="chart.bar.fill" accent="systemIndigo" heading={tr("进程占用")} series={peaks}
          value={peaks.length ? peaks[peaks.length - 1].toFixed(1) : "—"} unit={peaks.length ? "%" : ""}
          note={peaks.length ? tr("CPU 最高 · {0}", name) : hint} />
      </ZoomLink>
    </HStack>
  );
}

export function Meters({ model, namespace }: { model: Overview; namespace: NamespaceID }) {
  useLanguage();
  const { summary, connected } = model;
  const health = summary?.health == null ? null : Math.min(100, Math.max(0, summary.health));
  const disk = summary?.storage;
  const [used, unit] = disk ? formatBytes(disk.used).split(" ") : ["—", ""];
  const hint = !connected ? tr("连接后查看") : !summary ? tr("读取中…") : tr("暂无数据");
  return (
    <VStack spacing={12}>
      <HStack spacing={12}>
        <ZoomLink id="health" namespace={namespace} destination={<BatteryPage />} plain>
          <Meter symbol="battery.100percent" accent="systemGreen" heading={tr("电池健康")} track="battery"
            value={health == null ? "—" : String(health)} unit={health == null ? "" : "%"}
            note={summary?.cycles != null ? tr("循环 {0} 次", summary.cycles) : hint} fraction={(health ?? 0) / 100} />
        </ZoomLink>
        <ZoomLink id="disk" namespace={namespace} destination={<AppsPage />} plain>
          <Meter symbol="internaldrive.fill" accent="systemBlue" heading={tr("已用存储")} track="storage"
            value={used} unit={unit} note={disk ? tr("共 {0}", formatBytes(disk.total)) : hint}
            fraction={disk ? disk.used / disk.total : 0} />
        </ZoomLink>
      </HStack>
      <LiveMeters owner={model.session} active={model.active} selected={model.selected} namespace={namespace} />
    </VStack>
  );
}
