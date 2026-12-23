import type { Candidate } from "../shared/types"

// Inspect only local application dictionaries. No dictionary text is used as
// executable code. A command must match a supported public playback contract.
export function classify(xml: string): Candidate["kind"] | undefined {
  const play = /<command\b[^>]*\bname="play"/i.test(xml)
  const pause = /<command\b[^>]*\bname="pause"/i.test(xml)
  const toggle = /<command\b[^>]*\bname="playpause"/i.test(xml)
  if (play && pause) {
    if (
      /<property\b[^>]*\bname="player state"/i.test(xml) &&
      /<enumerator\b[^>]*\bname="playing"/i.test(xml) &&
      /<enumerator\b[^>]*\bname="paused"/i.test(xml)
    )
      return "state"
    if (/<property\b[^>]*\bname="playing"/i.test(xml)) {
      if (
        /<class(?:-extension)?\b[^>]*(?:extends|name)="document"[^>]*>(?:(?!<\/class)[\s\S])*?<property\b[^>]*name="playing"/i.test(
          xml,
        )
      )
        return "document"
      if (
        /<class(?:-extension)?\b[^>]*(?:extends|name)="application"[^>]*>(?:(?!<\/class)[\s\S])*?<property\b[^>]*name="playing"/i.test(
          xml,
        )
      )
        return "boolean"
    }
  }
  if (toggle) return "toggle"
}

// The visible icon describes the action available now, not the current state.
export function playingFromAction(label: string) {
  const text = label.trim()
  if (/^(暂停|暂停播放|pause|pause playback)$/i.test(text)) return true
  if (/^(播放|继续播放|恢复播放|play|resume|resume playback)$/i.test(text)) return false
}

export function playingFromButton(identifier: string, label: string) {
  const symbol = /^(play|pause)(?:\.circle)?(?:\.fill)?$/i.exec(identifier)
  if (!symbol) return
  const playing = playingFromAction(label)
  if (playing === undefined || playing !== (symbol[1].toLowerCase() === "pause")) return
  return playing
}

export type PlaybackAction = "playing" | "paused" | "toggle"
export function actionState(label: string, identifier = ""): PlaybackAction | undefined {
  const playing =
    identifier && !/^playpause\b/i.test(identifier)
      ? playingFromButton(identifier, label)
      : playingFromAction(label)
  if (playing != null) return playing ? "playing" : "paused"
  if (/^(播放\s*[/／或]\s*暂停|play\s*(?:[/／]|or)\s*pause)$/i.test(label.trim())) return "toggle"
}

export function endelState(names: unknown): PlaybackAction | undefined {
  if (!Array.isArray(names) || !names.some((s) => /(?:^|_)playback-control$/.test(s))) return
  if (names.some((s) => /(?:^|_)background-color-white$/.test(s))) return "paused"
  if (names.some((s) => /(?:^|_)background-color-gray-1$/.test(s))) return "playing"
  return "toggle"
}
