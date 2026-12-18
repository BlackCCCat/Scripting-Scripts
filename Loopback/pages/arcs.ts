import type { CanvasRenderingContext, CanvasSize } from "scripting";

// The centers sit outside the viewport. Size the arcs from the corners so
// neither crosses the status text when the available height changes.
export function drawGlassArcs(
  ctx: CanvasRenderingContext,
  { width, height }: CanvasSize,
  dark: boolean,
  home: boolean,
) {
  if (width <= 0 || height <= 0) return;
  const scale = Math.min(width / 402, height / 710);
  ctx.save();
  ctx.globalAlpha = home ? 1 : 0.52;

  function glow(x: number, y: number, radius: number, rgb: string, alpha: number) {
    const fill = ctx.createRadialGradient(x, y, 0, x, y, radius);
    fill.addColorStop(0, `rgba(${rgb},${alpha})`);
    fill.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, width, height);
  }

  const spread = Math.min(width, height * 0.73);
  glow(width * 1.02, height * 0.103, spread, dark ? "34,110,233" : "71,138,250", dark ? 0.74 : 0.57);
  glow(-width * 0.025, height * 0.526, spread * 1.095, dark ? "0,133,144" : "92,226,255", dark ? 0.6 : 0.74);
  glow(width, height * 0.804, spread * 0.92, dark ? "102,61,222" : "149,146,255", dark ? 0.61 : 0.76);
  glow(width * 0.36, height * 1.058, spread * 0.66, dark ? "0,125,212" : "133,255,255", dark ? 0.58 : 0.82);

  function arc(x: number, y: number, radius: number, band: number) {
    const fill = ctx.createRadialGradient(x, y, radius - band, x, y, radius + band);
    fill.addColorStop(0, "rgba(68,123,255,0)");
    fill.addColorStop(0.28, dark ? "rgba(20,99,178,0.29)" : "rgba(35,111,221,0.16)");
    fill.addColorStop(0.4, dark ? "rgba(5,99,194,0.45)" : "rgba(36,108,235,0.32)");
    fill.addColorStop(0.43, dark ? "rgba(87,178,255,0.70)" : "rgba(255,255,255,0.70)");
    fill.addColorStop(0.45, dark ? "rgba(115,157,255,0.51)" : "rgba(208,246,255,0.53)");
    fill.addColorStop(0.59, dark ? "rgba(91,88,247,0.13)" : "rgba(88,136,255,0.11)");
    fill.addColorStop(0.71, dark ? "rgba(44,223,253,0.22)" : "rgba(239,253,255,0.52)");
    fill.addColorStop(0.72, dark ? "rgba(68,203,255,0.19)" : "rgba(55,115,241,0.15)");
    fill.addColorStop(1, "rgba(72,190,255,0)");
    ctx.fillStyle = fill;
    ctx.fillRect(0, 0, width, height);

    function edge(offset: number, color: string, lineWidth: number) {
      ctx.beginPath();
      ctx.arc(x, y, radius + offset * band, 0, 2 * Math.PI);
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
    edge(0.44, dark ? "rgba(161,249,255,0.68)" : "rgba(255,255,255,0.95)", 1.25);
    edge(-0.14, dark ? "rgba(129,217,255,0.65)" : "rgba(255,255,255,0.79)", 1.1);
    edge(0.5, dark ? "rgba(120,205,254,0.20)" : "rgba(255,255,255,0.48)", 0.75);
  }

  arc(width + 68 * scale, -16 * scale, 225 * scale, 84 * scale);
  arc(-114 * scale, height - 162 * scale, 290 * scale, 86 * scale);
  ctx.restore();
}
