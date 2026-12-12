export const knobSize = 42
export const slideInset = 4
export const trackHeight = knobSize + slideInset * 2

export function slideStarted(width: number, start: number, reverse: boolean): boolean {
  const distanceFromEnd = reverse ? width - start : start
  return width > trackHeight && distanceFromEnd >= 0 && distanceFromEnd <= trackHeight
}

export function slideCompleted(width: number, start: number, horizontal: number, vertical: number, reverse: boolean): boolean {
  const travel = width - trackHeight
  const distance = reverse ? -horizontal : horizontal
  return slideStarted(width, start, reverse) &&
    distance >= Math.max(24, travel - 8) && distance >= Math.abs(vertical)
}

export function shouldPulseDuringSlide(direction: number, time: number, last?: { direction: number; time: number }): boolean {
  if (direction === 0) return false
  if (!last) return true
  return time - last.time >= (last.direction === direction ? 50 : 25)
}
