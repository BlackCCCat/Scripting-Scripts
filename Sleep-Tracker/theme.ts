import type { Color, DynamicShapeStyle } from "scripting"
import type { SleepStageKey } from "./types"

export const palette = {
  accent: "#33C7B2",
  link: { light: "#235EE6", dark: "#82B5FF" },
  positive: { light: "#01796F", dark: "#64E6CB" },
  accentDeep: "#1D9F8D",
  ink: "label",
  mutedInk: "secondaryLabel",
  page: {
    light: { colors: ["#E0F0FF", "#F3F7FC", "#EFF3FA"], startPoint: "top", endPoint: "bottom" },
    dark: { colors: ["#142C49", "#0A1526", "#091324"], startPoint: "top", endPoint: "bottom" },
  } as DynamicShapeStyle,
  card: { light: "#FFFFFF", dark: "#152438" },
  cardSoft: { light: "#EDF3FA", dark: "#22344B" },
  line: "separator",
  okay: "#F3B548",
  poor: "#FF7B7B",
  sleepCore: "#4D7BF3",
  sleepDeep: "#5C59D0",
  sleepREM: "#44B5E6",
  awake: "#FF915C",
  inBed: "systemGray3",
  unspecified: "#9F79FF",
} as const

export function stageColor(stage: SleepStageKey): Color {
  switch (stage) {
    case "asleepDeep":
      return palette.sleepDeep
    case "asleepCore":
      return palette.sleepCore
    case "asleepREM":
      return palette.sleepREM
    case "awake":
      return palette.awake
    case "inBed":
      return palette.inBed
    case "asleepUnspecified":
      return palette.unspecified
  }
}

export function bedtimeIcon(minutes: number | null) {
  if (minutes == null || !Number.isFinite(minutes)) return 5
  const time = Math.round(minutes)
  return [1410, 1470, 1530, 1590].filter((end) => time > end).length
}

export function chargeColor(score: number | null) {
  if (score == null) return "white"
  if (score >= 85) return "#78F0D6"
  if (score >= 70) return "#A7CCFF"
  return score >= 60 ? "#FFD57D" : "#FF9A99"
}

export function scoreLabel(score: number | null): string {
  if (score == null) return "等待睡眠记录"
  if (score >= 90) return "非常好"
  if (score >= 80) return "还不错"
  if (score >= 70) return "一般"
  if (score >= 60) return "偏弱"
  return "需要调整"
}
