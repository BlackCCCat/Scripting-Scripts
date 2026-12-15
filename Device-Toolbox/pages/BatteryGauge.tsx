import { tr } from "../core/i18n";
import { HStack, Text, VStack, ZStack, useColorScheme } from "scripting";
import type { BatteryReport } from "../kit/services";
import { RevealCanvas } from "./RevealCanvas";

function Reading({ title, value }: { title: string; value: string }) {
  return (
    <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <Text font="footnote" foregroundStyle="secondaryLabel">{title}</Text>
      <Text font="headline" fontDesign="rounded" lineLimit={1} minScaleFactor={0.65} monospacedDigit>{value}</Text>
    </VStack>
  );
}

function value(number: number | null, unit: string, digits = 0) {
  return number === null ? "—" : `${number.toFixed(digits)} ${unit}`;
}

export function BatteryGauge({ report }: { report: BatteryReport }) {
  const dark = useColorScheme() === "dark";
  const health = report.healthPercent;
  const percent = health == null ? 0 : Math.max(0, Math.min(health, 100));
  return (
    <HStack spacing={16} padding={{ vertical: 14 }}>
      <ZStack frame={{ maxWidth: 148, minHeight: 148, maxHeight: 148 }}>
        <RevealCanvas
          duration={health == null ? 0 : 0.78}
          draw={(ctx, { width, height }, progress) => {
            const radius = Math.min(width, height) / 2 - 2;
            const count = Math.round(80 * percent / 100 * (1 - (1 - progress) ** 3));
            const tint = ctx.createLinearGradient(0, height, width, 0);
            tint.addColorStop(0, dark ? "#32D4AD" : "#009F7B");
            tint.addColorStop(1, dark ? "#95F492" : "#36C75C");
            ctx.translate(width / 2, height / 2);
            ctx.lineWidth = Math.max(1, radius / 25);
            ctx.lineCap = "round";
            const filled = percent >= 85 ? tint : percent >= 80 ? "#FF9500" : "#FF453A";
            const track = dark ? "#344342" : "#DDE8E6";
            // 同色刻度合并成一条路径，每帧最多描边两次。
            for (const [start, end, color] of [[0, count, filled], [count, 80, track]] as const) {
              if (start === end) continue;
              ctx.strokeStyle = color;
              ctx.beginPath();
              for (let i = start; i < end; i++) {
                const angle = (i / 80 + 0.25) * Math.PI * 2;
                const x = Math.cos(angle), y = Math.sin(angle);
                const inner = radius * (i % 5 === 0 ? 0.79 : 0.86);
                ctx.moveTo(x * inner, y * inner);
                ctx.lineTo(x * radius, y * radius);
              }
              ctx.stroke();
            }
          }}
        />
        <VStack spacing={2} padding={{ horizontal: 22 }}>
          <Text font={30} fontWeight="bold" fontDesign="rounded" lineLimit={1} minScaleFactor={0.52}>
            {health === null ? "—" : `${percent}%`}
          </Text>
          <Text font="caption" foregroundStyle="secondaryLabel">{tr("健康度")}</Text>
        </VStack>
      </ZStack>
      <VStack alignment="leading" spacing={12}>
        <Reading title={tr("循环次数")} value={value(report.cycleCount, tr("次"))} />
        <Reading title={tr("满充容量")} value={value(report.fullChargeCapacity, "mAh")} />
        <Reading title={tr("设计容量")} value={value(report.designCapacity, "mAh")} />
      </VStack>
    </HStack>
  );
}

export function BatteryReadings({ report }: { report: BatteryReport }) {
  return (
    <HStack spacing={8} padding={{ vertical: 8 }}>
      <Reading title={tr("温度")} value={value(report.temperatureC, "°C", 1)} />
      <Reading title={tr("电压")} value={value(report.voltageV, "V", 3)} />
      <Reading title={tr("电流")} value={value(report.amperageMA, "mA")} />
    </HStack>
  );
}
