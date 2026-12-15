import { Canvas, ZStack, useMemo, type CanvasRenderingContext, type CanvasSize } from "scripting";
import { marketingName } from "../../kit/services";

type Pen = CanvasRenderingContext;

// 仅对已知机型指定屏幕开孔，避免用市场代数猜测未知设备。
function deviceProfile(identifier: string, family: string) {
  const name = marketingName(identifier) || family;
  const tablet = identifier.startsWith("iPad") || family === "iPad";
  const known = name !== identifier && name.startsWith("iPhone ");
  const classic = known && /^iPhone (8|SE)/.test(name);
  const notch = known && /^(iPhone (X|11|12|13)|iPhone 14( Plus)?$|iPhone 1[67]e$)/.test(name);
  const island = !tablet && !classic && !notch && (Device.hasDynamicIsland ?? known);
  const scale = tablet ? 1.24 : /Max|Plus/.test(name) ? 1.08 : /mini/.test(name) ? 0.86 : classic ? 0.92 : 1;
  return { tablet, classic, notch, island, scale, air: name === "iPhone Air" };
}

const profile = deviceProfile(Device.hardwareModel?.trim() || "", Device.model);
export function deviceName() { return marketingName(Device.hardwareModel?.trim() || "") || Device.model; }

function gradient(ctx: Pen, x: number, y: number, endX: number, endY: number, colors: string[]) {
  const paint = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, index) => paint.addColorStop(index / (colors.length - 1), color));
  return paint;
}

function rounded(ctx: Pen, x: number, y: number, width: number, height: number, r: number) {
  const right = x + width, bottom = y + height;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(right, y, right, bottom, r);
  ctx.arcTo(right, bottom, x, bottom, r);
  ctx.arcTo(x, bottom, x, y, r);
  ctx.arcTo(x, y, right, y, r);
  ctx.closePath();
}

function drawPhone(ctx: Pen, size: CanvasSize) {
  ctx.save();
  const scale = profile.scale * Math.min(size.width / 366, 1.16);
  ctx.translate(size.width * 0.76, 18);
  ctx.rotate(12 * Math.PI / 180);
  ctx.scale(scale, scale);
  ctx.translate(19, 0);

  const radius = profile.classic ? 13 : profile.tablet ? 10 : 18;
  const rim = profile.air ? 1 : 1.8;
  rounded(ctx, -54, 0, 108, 220, radius);
  ctx.fillStyle = gradient(ctx, -54, 0, 54, 13, ["#778BA4", "#FFFFFF", "#53647D", "#F0F7FF"]);
  ctx.fill();
  rounded(ctx, -54 + rim, rim, 108 - 2 * rim, 215, radius - rim);
  ctx.fillStyle = "#060810";
  ctx.fill();

  const top = profile.classic ? 20 : profile.tablet ? 8 : 4.5;
  const half = profile.tablet ? 47 : 49.5;
  rounded(ctx, -half, top, half * 2, 190, profile.classic ? 1 : radius - 4);
  ctx.clip();
  ctx.fillStyle = gradient(ctx, -20, 0, 20, 105, ["#111C78", "#248AFF", "#91EFFF"]);
  ctx.fillRect(-54, 0, 108, 200);
  const colors = [
    ["#94FFFF", "#0783ED", "#111471"],
    ["#DCF2FF", "#7853F8", "#12126D"],
    ["#C4FFFF", "#1B76FF", "#092275"],
  ];
  colors.forEach((stops, index) => {
    ctx.beginPath();
    ctx.moveTo(-62, 130 + 11 * index);
    ctx.bezierCurveTo(-46, 39 + 2 * index, 48, 99 + 14 * index, 54, 10 + 39 * index);
    ctx.lineTo(60, 210);
    ctx.lineTo(-62, 210);
    ctx.closePath();
    ctx.fillStyle = gradient(ctx, 0, 53 + index * 24, 29, 110 + index * 24, stops);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.72)";
    ctx.lineWidth = 0.6;
    ctx.stroke();
  });
  if (profile.notch || profile.island) {
    if (profile.notch) rounded(ctx, -21, 0, 42, 15, 6);
    else rounded(ctx, -15, 8, 30, 8.6, 4.3);
    ctx.fillStyle = "#03040A";
    ctx.fill();
  }
  ctx.restore();
}

function drawSky(ctx: Pen, size: CanvasSize) {
  ctx.fillStyle = gradient(ctx, 0, 95, size.width, 10, ["#142E72", "#1660DE", "#84EBFF"]);
  ctx.fillRect(0, 0, size.width, size.height);
}

// Keep the paths static. SwiftUI animates each layer while JS is busy connecting.
function wave(tint: string, y: number, stretch: number, duration: number) {
  function draw(ctx: Pen, size: CanvasSize) {
    ctx.scale(size.width / 366, size.height / 151);
    ctx.beginPath();
    ctx.moveTo(-4, 142 + y);
    ctx.bezierCurveTo(68, 151 + y, 113, 61 + y, 198, 94 + y);
    ctx.bezierCurveTo(265, 120 + y, 298, 130 + y, 382, 26 + y);
    ctx.lineTo(382, 170);
    ctx.lineTo(-4, 170);
    ctx.closePath();
    ctx.globalAlpha = 0.67;
    ctx.fillStyle = gradient(ctx, 187, 78 + y, 187, 146 + y, [tint, "#2846D2"]);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.4)";
    ctx.lineWidth = 0.65;
    ctx.stroke();
  }
  return { tint, stretch, duration, draw };
}

const waves = [
  wave("#86E4FF", 0, 1.18, 1.05),
  wave("#C8B4FF", 15, 0.85, 1.3),
  wave("#6CF4FF", 30, 1.24, 0.9),
];

export function DeviceArt({ active, pending, connected }: { active: boolean; pending: boolean; connected: boolean }) {
  const moving = active && pending;
  return useMemo(() => (
    <ZStack clipped>
      <Canvas opaque draw={drawSky} />
      {waves.map(({ tint, stretch, duration, draw }) => (
        <Canvas
          key={tint} opaque={false} draw={draw}
          scaleEffect={{ x: moving ? 1.08 : 1, y: moving ? stretch : 1, anchor: "bottom" }}
          animation={{
            value: moving,
            animation: moving ? Animation.smooth({ duration }).repeatForever(true) : Animation.easeOut(0.35),
          }}
        />
      ))}
      <Canvas
        opaque={false} draw={drawPhone}
        rotationEffect={{ degrees: connected ? 0 : 2, anchor: "topTrailing" }}
        offset={{ x: 0, y: connected ? 0 : 8 }}
        animation={{ value: connected, animation: Animation.easeOut(0.55) }}
      />
    </ZStack>
  ), [moving, connected]);
}
