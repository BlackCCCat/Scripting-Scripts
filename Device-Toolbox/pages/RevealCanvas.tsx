import { Canvas, TimelineCanvas, useEffect, useState, type CanvasRenderingContext, type CanvasSize } from "scripting";

type Props = {
  duration: number;
  draw: (ctx: CanvasRenderingContext, size: CanvasSize, progress: number) => void;
};

// 仅在入场时短暂绘制动画。最终帧交给普通 Canvas，数据更新不会重启动画。
export function RevealCanvas({ duration, draw }: Props) {
  const [finished, setFinished] = useState(false);
  const moving = !finished && duration > 0 && typeof TimelineCanvas !== "undefined";
  useEffect(() => {
    if (!moving) return;
    const timer = setTimeout(() => setFinished(true), duration * 1000);
    return () => clearTimeout(timer);
  }, [duration, moving]);
  return moving ? (
    <TimelineCanvas opaque={false} accessibilityHidden schedule={{ minimumInterval: 1 / 30 }}
      draw={(ctx, size, time) => draw(ctx, size, Math.min(1, Math.max(0, time / duration)))} />
  ) : (
    <Canvas opaque={false} accessibilityHidden draw={(ctx, size) => draw(ctx, size, 1)} />
  );
}
