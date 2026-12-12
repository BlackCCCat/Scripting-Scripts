import {
  Capsule, Circle, Image, SVG, Text, ZStack,
  useEffect, useMemo, useRef, useState, type DragGestureDetails,
} from "scripting"
import { glassSurface } from "./glass"
import type { Mode } from "./teleport"
import { knobSize, shouldPulseDuringSlide, slideCompleted, slideInset, slideStarted, trackHeight } from "./slideGesture"

// The circle coordinates and transparent dots come from the Tailscale press kit.
const tailscaleIcon = (color: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="169" height="169" viewBox="0 0 169 169">
  <g fill="${color}">
    <circle cx="30.5" cy="84.5" r="18"/><circle cx="84.5" cy="84.5" r="18"/>
    <circle cx="138.5" cy="84.5" r="18"/><circle cx="84.5" cy="138.5" r="18"/>
    <g fill-opacity=".4">
      <circle cx="30.5" cy="30.5" r="18"/><circle cx="84.5" cy="30.5" r="18"/><circle cx="138.5" cy="30.5" r="18"/>
      <circle cx="30.5" cy="138.5" r="18"/><circle cx="138.5" cy="138.5" r="18"/>
    </g>
  </g>
</svg>`

export function ConnectionIcon({ mode }: { mode: Mode }) {
  if (mode === "lan") return <Image systemName="wifi" font="caption" foregroundStyle="systemBlue" accessibilityHidden />
  const dark = Device.colorScheme === "dark"
  const color = mode === "app" ? (dark ? "#5AA7FF" : "#007AFF") : (dark ? "#FFFFFF" : "#1E1E1F")
  return <SVG code={tailscaleIcon(color)} resizable frame={{ width: 16, height: 16 }} accessibilityHidden />
}

export type PendingSlide = { title: string; targetActive: boolean }
type SlideCommand = "start" | "restore" | "refresh"

export function SlideControl({ width, action, disabled, pending, active, refresh, disabledTitle }: {
  width: number
  action: (command: SlideCommand) => void | Promise<void>
  disabled: boolean
  pending?: PendingSlide
  active: boolean
  refresh?: boolean
  disabledTitle: string
}) {
  const [distance, setDistance] = useState(0)
  const [cue, setCue] = useState(0)
  const [submittedCommand, setSubmittedCommand] = useState<SlideCommand | undefined>(undefined)
  const dragging = useRef(false)
  const feedbackPosition = useRef(0)
  const lastPulse = useRef<{ time: number; direction: number } | undefined>(undefined)
  const submitting = useRef(false)
  const command = active ? refresh ? "refresh" : "restore" : "start"
  const locked = disabled || !!pending || !!submittedCommand
  const currentAction = useRef<{ command: SlideCommand; width: number; run: typeof action } | undefined>(undefined)
  currentAction.current = locked ? undefined : { command, width, run: action }
  const instructions = { start: "向右滑动模拟定位", restore: "向左滑动恢复定位", refresh: "轻点更新，左滑恢复定位" }
  const progress = { start: "正在设定模拟位置", restore: "正在恢复定位", refresh: "正在更新位置" }
  const label = pending?.title ?? (submittedCommand ? progress[submittedCommand] : disabled ? disabledTitle : instructions[command])
  const travel = Math.max(0, width - trackHeight)
  const unavailable = locked && !pending && !submittedCommand
  const displayActive = pending?.targetActive ?? (submittedCommand ? submittedCommand !== "restore" : active)
  const dragDistance = locked ? 0 : Math.min(distance, travel)
  const displayCommand = submittedCommand ?? (command === "refresh" && dragDistance > 0 ? "restore" : command)
  const icon = { start: "arrow.right", restore: "arrow.left", refresh: "arrow.clockwise" }[displayCommand]
  const tint = unavailable ? "systemGray3" : displayCommand === "restore" ? "systemRed" : "systemBlue"
  const canDrag = !locked && travel > 0
  const thumbOffset = displayActive ? travel - dragDistance : dragDistance
  const filledFraction = travel > 0 ? thumbOffset / travel : Number(displayActive)
  const labelWidth = Math.max(1, width - trackHeight * 2)

  useEffect(() => {
    dragging.current = false
    feedbackPosition.current = 0
    lastPulse.current = undefined
    setDistance(0)
  }, [command, locked, width])

  useEffect(() => {
    if (!canDrag || active) return
    const timer = setTimeout(() => {
      if (!dragging.current) setCue(value => value + 1)
    }, 180)
    return () => clearTimeout(timer)
  }, [canDrag, active])

  // Keep the same native gesture and painted views mounted when the command locks the slider.
  const { drag, confirm, tapRefresh } = useMemo(() => {
    async function submit(command: SlideCommand) {
      const next = currentAction.current
      if (submitting.current || !next) return
      submitting.current = true
      dragging.current = false
      setSubmittedCommand(command)
      try {
        if (!Device.isMac) HapticFeedback.mediumImpact()
        await next.run(command)
      } finally {
        setDistance(0)
        setSubmittedCommand(undefined)
        submitting.current = false
      }
    }

    function confirm() {
      const current = currentAction.current
      if (current) void submit(current.command)
    }

    const tapRefresh = {
      coordinateSpace: "local" as const,
      perform: ({ x }: { x: number }) => {
        const current = currentAction.current
        if (current?.command === "refresh" && slideStarted(current.width, x, true)) void confirm()
      },
    }

    const drag = {
      minDistance: 4,
      coordinateSpace: "local" as const,
      onChanged: ({ startLocation, translation }: DragGestureDetails) => {
        const current = currentAction.current
        if (submitting.current || !current) return
        const { width } = current
        const active = current.command !== "start"
        if (!dragging.current && Math.abs(translation.width) < Math.abs(translation.height)) return
        dragging.current = slideStarted(width, startLocation.x, active)
        if (!dragging.current) return
        const travel = width - trackHeight
        const displacement = active ? -translation.width : translation.width
        const next = Math.max(0, Math.min(displacement, travel))
        if (displacement >= travel && slideCompleted(width, startLocation.x, translation.width, translation.height, active)) {
          void submit(active ? "restore" : "start")
          return
        }
        setDistance(next)
        const movement = next - feedbackPosition.current
        if (Math.abs(movement) < 1) return
        feedbackPosition.current = next
        const time = Date.now()
        const direction = Math.sign(movement)
        if (!Device.isMac && shouldPulseDuringSlide(direction, time, lastPulse.current)) {
          lastPulse.current = { time, direction }
          HapticFeedback.lightImpact()
        }
      },
      onEnded: ({ startLocation, translation }: DragGestureDetails) => {
        const current = currentAction.current
        if (submitting.current || !current) return
        const beganAtThumb = dragging.current
        dragging.current = false
        feedbackPosition.current = 0
        lastPulse.current = undefined
        const active = current.command !== "start"
        if (beganAtThumb && slideCompleted(
          current.width, startLocation.x, translation.width, translation.height, active,
        )) {
          void submit(active ? "restore" : "start")
        } else {
          setDistance(0)
        }
      },
    }
    return { drag, confirm, tapRefresh }
  }, [])

  return (
    <ZStack alignment="leading" frame={{ width, height: trackHeight }}
      environments={{ layoutDirection: "leftToRight" }} contentShape="capsule"
      onDragGesture={drag} onTapGesture={tapRefresh}
      accessibilityElement="ignore" accessibilityAddTraits="isButton"
      accessibilityLabel={label} accessibilityHint={locked ? "暂时不可操作" : "轻点两下确认"}
      accessibilityAction={confirm}>
      <Capsule fill="clear" frame={{ width, height: trackHeight }} {...glassSurface("capsule")} />
      <Capsule fill="systemBlue" opacity={filledFraction * 0.18} allowsHitTesting={false}
        frame={{ width: Math.min(width, thumbOffset + trackHeight), height: trackHeight }} />
      <Text font="caption" foregroundStyle="secondaryLabel" multilineTextAlignment="center"
        lineLimit={2} frame={{ width: labelWidth, height: trackHeight, alignment: "center" }}
        offset={{ x: (width - labelWidth) / 2, y: 0 }} accessibilityHidden allowsHitTesting={false}>{label}</Text>
      <ZStack frame={{ width: knobSize, height: knobSize }} offset={{ x: slideInset + thumbOffset, y: 0 }}>
        <Circle fill={tint} frame={{ width: knobSize, height: knobSize }} />
        <Image systemName={icon} foregroundStyle={unavailable ? "label" : "white"} font="headline"
          symbolEffect={{ effect: Number.parseInt(Device.systemVersion, 10) >= 18 ? "wiggleRight" : "bounce",
            value: cue, options: { nonRepeating: true } }} />
      </ZStack>
    </ZStack>
  )
}
