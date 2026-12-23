import type { Target } from "./CoreAudio"

type HAL = {
  number(id: number, code: string): number
  ids(id: number, code: string, scope: string): number[]
  rate(id: number): number
  string?(id: number, code: string): string
}

// HAL can report the physical endpoint for a one-member aggregate. Follow
// only an unambiguous, active subdevice with the same clock and sample rate.
export function endpoint(h: HAL, id: number) {
  if (!id || h.number(id, "tran") !== 0x67727570) return id
  if (!h.string || h.ids(id, "agrp", "glob").length !== 1) return 0
  const uid = h.string(id, "amst")
  if (!uid) return 0
  return (
    h
      .ids(1, "dev#", "glob")
      .find((x) => x !== id && h.string!(x, "uid ") === uid && h.rate(x) === h.rate(id)) ?? 0
  )
}

// A process may pause without leaving HAL. A recycled object ID must never inherit its gain.
export function matchesRoute(
  h: HAL,
  targets: Target[],
  owner: number,
  output: number,
  hz: number,
  routed: boolean,
  selected = output,
) {
  if (
    !targets.length ||
    !output ||
    !(hz > 0) ||
    h.number(1, "dOut") !== selected ||
    (selected !== output && endpoint(h, selected) !== output) ||
    h.rate(output) !== hz
  )
    return false
  const seen = new Set<number>()
  return targets.every(({ id, pid }) => {
    if (!id || pid <= 1 || pid === owner || seen.has(id) || h.number(id, "ppid") !== pid) return false
    seen.add(id)
    if (!h.number(id, "piro")) return routed
    const devices = h.ids(id, "pdv#", "outp")
    return devices.length === 1 && devices[0] === output
  })
}

// null means the original process no longer owns this HAL object. An empty
// string means there is no usable route yet (switching, paused or multi-output).
export function recoveryOutput(h: HAL, targets: Target[], owner: number): string | null {
  if (
    !targets.length ||
    targets.some((t) => !t.id || t.pid <= 1 || t.pid === owner || h.number(t.id, "ppid") !== t.pid)
  )
    return null
  const id = h.number(1, "dOut")
  if (!id) return ""
  const hz = h.rate(id)
  return matchesRoute(h, targets, owner, endpoint(h, id), hz, false, id) ? id + ":" + hz : ""
}
