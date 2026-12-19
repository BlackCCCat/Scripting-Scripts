import type { State } from "../monitor"
import { cards, uptime, type Card } from "./cards"

// The monitor publishes immutable snapshots. Compute the card list once per snapshot.
const indexes = new WeakMap<State, Map<string, Card>>()

export function cardIndex(state: State): ReadonlyMap<string, Card> {
  let index = indexes.get(state)
  if (!index) {
    index = new Map(cards(state).map((card) => [card.id, card]))
    indexes.set(state, index)
  }
  return index
}

export function sameInputs(previous: unknown[], next: unknown[]) {
  return previous.length === next.length && next.every((value, i) => Object.is(previous[i], value))
}

export function layoutInputs(state: State) {
  const inputs: unknown[] = [state.errors, state.blocked]
  for (const card of cardIndex(state).values()) inputs.push(card.id, card.title, card.icon, card.color)
  return inputs
}

export function compactHeader() {
  return (Device.sceneBounds?.width ?? 1000) < 540
}

export function headerInputs(state: State) {
  const d = state.device
  return [
    state.icon,
    state.inventory,
    d.model,
    d.ram,
    d.os,
    d.thermal,
    uptime(state),
    state.errors,
    state.paused,
    state.blocked,
    !!state.sample,
    compactHeader(),
  ]
}

export function controlInputs(state: State) {
  return [state.seconds, state.paused]
}

export function tileInputs(state: State, id: string) {
  const card = cardIndex(state).get(id)
  if (!card) return []
  // Rounded labels can stay identical while the sparkline, bars or process list change.
  return [
    card.title,
    card.icon,
    card.value,
    card.left,
    card.right,
    card.color,
    card.fraction,
    card.symbol,
    card.chart,
    card.secondary,
    card.chart ? state.history : undefined,
    id === "cores" ? state.readings : undefined,
    id === "process" ? state.processes : undefined,
  ]
}
