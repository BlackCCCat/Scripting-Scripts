// Count acknowledged bytes only. Polling the same progress twice must not
// trigger a repaint or turn time spent cleaning up into upload time.
type Point = { sent: number; seconds: number }

export function uploadProgress() {
  const history: Point[] = [{ sent: 0, seconds: 0 }]
  let lastPaint = -Infinity
  let lastSent = -1
  return (sample: Point & { total: number }, now = Date.now()) => {
    const { sent, seconds, total } = sample
    if (sent <= lastSent) return
    const firstWrite = lastSent <= 0
    lastSent = sent
    if (sent > 0) history.push({ sent, seconds })
    while (history.length > 2 && history[1].seconds <= seconds - 2) history.shift()
    if (!firstWrite && sent < total && now >= lastPaint && now - lastPaint < 250) return
    lastPaint = now
    const start = history[0]
    const elapsed = seconds - start.seconds
    return { bytesPerSecond: elapsed >= 0.5 ? (sent - start.sent) / elapsed : undefined }
  }
}
