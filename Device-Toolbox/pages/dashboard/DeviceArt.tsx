import { Canvas, ZStack, useMemo, type CanvasRenderingContext, type CanvasSize } from "scripting";
import { marketingName } from "../../kit/services";
import { deviceFront } from "./deviceFront";

type Pen = CanvasRenderingContext;

const identifier = Device.hardwareModel?.trim() || "";
export function deviceName() { return marketingName(identifier) || Device.model; }

const front = deviceFront(identifier, deviceName(), Device.model, Device.hasDynamicIsland);

function gradient(ctx: Pen, x: number, y: number, endX: number, endY: number, colors: string[]) {
  const paint = ctx.createLinearGradient(x, y, endX, endY);
  colors.forEach((color, index) => paint.addColorStop(index / (colors.length - 1), color));
  return paint;
}

function rounded(ctx: Pen, x: number, y: number, width: number, height: number, r: number, left = r) {
  const right = x + width, bottom = y + height;
  ctx.beginPath();
  ctx.moveTo(x + left, y);
  ctx.arcTo(right, y, right, bottom, r);
  ctx.arcTo(right, bottom, x, bottom, r);
  ctx.arcTo(x, bottom, x, y, left);
  ctx.arcTo(x, y, right, y, left);
  ctx.closePath();
}

function drawWallpaper(ctx: Pen) {
  ctx.fillStyle = gradient(ctx, -20, 0, 20, 105, ["#111C78", "#248AFF", "#91EFFF"]);
  ctx.fillRect(-54, 0, 108, 250);
  const colors = [
    ["#94FFFF", "#0783ED", "#111471"],
    ["#DCF2FF", "#7853F8", "#12126D"],
    ["#C4FFFF", "#1B76FF", "#092275"],
  ];
  colors.forEach((stops, index) => {
    ctx.beginPath();
    ctx.moveTo(-62, 130 + 11 * index);
    ctx.bezierCurveTo(-46, 39 + 2 * index, 48, 99 + 14 * index, 54, 10 + 39 * index);
    ctx.lineTo(60, 225);
    ctx.lineTo(-62, 225);
    ctx.closePath();
    ctx.fillStyle = gradient(ctx, 0, 53 + index * 24, 29, 110 + index * 24, stops);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.72)";
    ctx.lineWidth = 0.6;
    ctx.stroke();
  });
}

// 合起的 Duo 只画外屏，左侧铰链保留一条金属高光。
function drawHinge(ctx: Pen, x: number, width: number, height: number) {
  rounded(ctx, x - 5, 1, width + 3, height, 19, 5);
  ctx.fillStyle = "#10182C";
  ctx.fill();
  rounded(ctx, x - 5, 1, 7, height - 1, 3.5);
  ctx.fillStyle = gradient(ctx, x - 5, 0, x + 2, 0, ["#334462", "#F1F6FF", "#8A9CB0", "#2A3453", "#0F1621", "#DCE3EE"]);
  ctx.fill();
  rounded(ctx, x - 1.5, 1, 2.2, height - 1, 1);
  ctx.fillStyle = "#161E31";
  ctx.fill();
}

function drawEarpiece(ctx: Pen) {
  rounded(ctx, -9, 9.8, 18, 1.5, 0.75);
  ctx.fillStyle = "#364057";
  ctx.fill();
  rounded(ctx, -16, 9, 3.2, 3.2, 1.6);
  ctx.fillStyle = "#1C2844";
  ctx.fill();
}

function drawCutout(ctx: Pen, top: number) {
  switch (front.cutout) {
    case "none":
    case "earpiece": return;
    case "miniNotch": rounded(ctx, -20, 0, 40, 15.2, 6); break;
    case "legacyNotch": rounded(ctx, -21, 0, 42, 15, 6); break;
    case "notch": rounded(ctx, -21, 0, 42, 15.2, 6); break;
    case "island": rounded(ctx, -15, top + 3.5, 30, 8.6, 4.3); break;
    case "compact": rounded(ctx, -11, top + 3.5, 22, 8, 4); break;
    case "duo": rounded(ctx, -11.5, top + 3.2, 23, 8.1, 4.05); break;
  }
  ctx.fillStyle = "#03040A";
  ctx.fill();
}

function drawPhone(ctx: Pen, size: CanvasSize) {
  if (size.width <= 0 || size.height <= 0) return;
  const { width, radius, rim, inset, cutout, top = inset, screenRadius = radius - inset } = front;
  const duo = cutout === "duo";
  const half = width / 2;
  const zoom = width / 108;
  const scale = Math.min(size.width / 366, 1.16) * (front.scale ?? 1);
  // 卡片只展示机身上部，窄屏下也让底边落在裁剪区外。
  const height = Math.max(220, size.height / scale + 24);
  ctx.save();
  ctx.translate(size.width * 0.76, duo ? 21 : 18);
  ctx.rotate(12 * Math.PI / 180);
  ctx.scale(scale, scale);
  ctx.translate(duo ? 14 : 19 * zoom, 0);

  if (duo) drawHinge(ctx, -half, width, height);
  rounded(ctx, -half, 0, width, height, radius, duo ? 3 : radius);
  ctx.fillStyle = gradient(ctx, -half, 0, half, 13, ["#778BA4", "#FFFFFF", "#53647D", "#F0F7FF"]);
  ctx.fill();
  rounded(ctx, -half + rim, rim, width - 2 * rim, height, radius - rim, duo ? 3 - rim : radius - rim);
  ctx.fillStyle = "#060810";
  ctx.fill();

  if (cutout === "earpiece") drawEarpiece(ctx);
  rounded(ctx, -half + inset, top, width - 2 * inset, height, screenRadius, duo ? 0.4 : screenRadius);
  ctx.clip();
  ctx.save();
  ctx.scale(zoom, duo ? 1.04 : zoom);
  drawWallpaper(ctx);
  ctx.restore();
  drawCutout(ctx, top);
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
