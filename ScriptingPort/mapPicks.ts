import type { Point } from "./teleport"

// MapKit can report both the map tap and the selected feature for one touch.
export function createMapPicks(commit: (point: Point, isFeature: boolean) => void) {
  let pending: { point: Point; isFeature: boolean } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function cancel() {
    clearTimeout(timer)
    timer = undefined
    pending = undefined
  }

  function receive(point: Point, isFeature: boolean) {
    if (!pending?.isFeature || isFeature) pending = { point, isFeature }
    if (timer !== undefined) return
    timer = setTimeout(() => {
      const pick = pending
      cancel()
      if (pick) commit(pick.point, pick.isFeature)
    }, 50)
  }

  return { receive, cancel }
}
