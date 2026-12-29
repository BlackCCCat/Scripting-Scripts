import {
  HAPTIC_LEVEL_MAX,
  HAPTIC_LEVEL_MIN,
  type RimeKeyboardSettings,
} from "../settings";
import type { KeyHitTarget } from "./types";

type CoreHapticsGlobals = {
  HapticEngine?: any;
  HapticPattern?: any;
  HapticEvent?: any;
  HapticEventParameter?: any;
};

type HapticPlayerPool = {
  players: any[];
  nextIndex: number;
};

const HAPTIC_PLAYER_POOL_SIZE = 3;
const SYSTEM_CLICK_MIN_INTERVAL_MS = 32;
let reusableHapticEngine: any = null;
let hapticEngineStartPromise: Promise<void> | null = null;
let hapticEngineReleasePromise: Promise<void> | null = null;
let hapticEngineGeneration = 0;
let hapticEngineReady = false;
let coreHapticsUnavailable = false;
let coreHapticsClickUnavailable = false;
const reusableHapticPlayers = new Map<string, HapticPlayerPool>();
let reusableClickPlayers: HapticPlayerPool | null = null;
let lastSystemClickAt = 0;
let cachedGraphemeSegmenter: Intl.Segmenter | undefined;
const queuedKeyboardActions: Array<() => void> = [];
const queuedKeyboardActionYieldModes: number[] = [];
const queuedKeyboardActionDiagnostics: Array<
  QueuedKeyboardActionDiagnosticEnvelope | null
> = [];
let queuedKeyboardActionTimer: ReturnType<typeof setTimeout> | null = null;
let queuedKeyboardActionHead = 0;
let keyboardActionMicrotaskScheduled = false;
let keyboardActionBatchRunning = false;
let keyboardActionQueueGeneration = 0;
let keyboardActionSequence = 0;
let keyboardActionDiagnosticSequence = 0;
let keyboardActionDiagnosticsEnabled = false;
let currentKeyboardActionDiagnosticContext:
  | KeyboardActionDiagnosticContext
  | null = null;

export type KeyboardActionDiagnosticContext = {
  keyId: string;
  gesture: string;
  touchStartedAt?: number;
  touchEndedAt: number;
  enqueuedAt: number;
  actionStartedAt: number;
  queueDepthAtEnqueue: number;
  actionSequence: number;
  sampleRequested: boolean;
  sampleConsumed: boolean;
  forceSample: boolean;
};

type QueuedKeyboardActionDiagnosticEnvelope = {
  keyId: string;
  gesture: string;
  touchStartedAt?: number;
  touchEndedAt: number;
  enqueuedAt: number;
  queueDepthAtEnqueue: number;
  sampleRequestedAtEnqueue: boolean;
  forceSampleAtEnqueue: boolean;
};

function keyboardActionNow() {
  const clock = (globalThis as unknown as {
    performance?: { now?: () => number };
  }).performance;
  return typeof clock?.now === "function" ? clock.now() : Date.now();
}

const KEYBOARD_ACTION_BATCH_BUDGET_MS = 8;
const KEYBOARD_ACTION_BATCH_LIMIT = 3;
const YIELD_BEFORE_ACTION = 1;
const YIELD_AFTER_ACTION = 2;
const SLOW_QUEUE_SAMPLE_THRESHOLD_MS = 8;
export const KEYBOARD_ACTION_DIAGNOSTIC_SAMPLE_INTERVAL = 4;

export function isPriorityDiagnosticKey(keyId: string) {
  return keyId === "space" || keyId === "numeric-space" ||
    keyId === "comma" || keyId === "backspace" ||
    keyId === "numeric-backspace" || keyId === "t9-backspace";
}

function pendingKeyboardActionCount() {
  return queuedKeyboardActions.length - queuedKeyboardActionHead;
}

function resetConsumedKeyboardActions() {
  queuedKeyboardActions.length = 0;
  queuedKeyboardActionYieldModes.length = 0;
  queuedKeyboardActionDiagnostics.length = 0;
  queuedKeyboardActionHead = 0;
}

function keyboardActionYieldMode(keyId?: string) {
  if (keyId === "comma") return YIELD_BEFORE_ACTION | YIELD_AFTER_ACTION;
  if (keyId === "space" || keyId === "numeric-space") {
    return YIELD_AFTER_ACTION;
  }
  return 0;
}

function scheduleKeyboardActionTimer() {
  queuedKeyboardActionTimer = setTimeout(runKeyboardActionBatch, 0);
}

function runKeyboardActionBatch() {
  queuedKeyboardActionTimer = null;
  keyboardActionMicrotaskScheduled = false;
  keyboardActionBatchRunning = true;
  const batchStartedAt = keyboardActionNow();
  let processed = 0;
  while (queuedKeyboardActionHead < queuedKeyboardActions.length) {
    const actionIndex = queuedKeyboardActionHead++;
    const action = queuedKeyboardActions[actionIndex];
    const diagnosticEnvelope = queuedKeyboardActionDiagnostics[actionIndex];
    const yieldsAfterAction =
      (queuedKeyboardActionYieldModes[actionIndex] & YIELD_AFTER_ACTION) !== 0;
    try {
      if (diagnosticEnvelope) {
        keyboardActionSequence += 1;
        const actionStartedAt = keyboardActionNow();
        currentKeyboardActionDiagnosticContext = {
          keyId: diagnosticEnvelope.keyId,
          gesture: diagnosticEnvelope.gesture,
          touchStartedAt: diagnosticEnvelope.touchStartedAt,
          touchEndedAt: diagnosticEnvelope.touchEndedAt,
          enqueuedAt: diagnosticEnvelope.enqueuedAt,
          actionStartedAt,
          queueDepthAtEnqueue: diagnosticEnvelope.queueDepthAtEnqueue,
          actionSequence: keyboardActionSequence,
          sampleRequested: diagnosticEnvelope.sampleRequestedAtEnqueue,
          sampleConsumed: false,
          forceSample: diagnosticEnvelope.forceSampleAtEnqueue ||
            actionStartedAt - diagnosticEnvelope.enqueuedAt >=
              SLOW_QUEUE_SAMPLE_THRESHOLD_MS,
        };
        try {
          action();
        } finally {
          currentKeyboardActionDiagnosticContext = null;
        }
      } else action();
    } catch (error) {
      console.error("Keyboard action failed", error);
    }
    processed += 1;
    if (
      yieldsAfterAction &&
      queuedKeyboardActionHead < queuedKeyboardActions.length
    ) {
      keyboardActionBatchRunning = false;
      scheduleKeyboardActionTimer();
      return;
    }
    if (
      queuedKeyboardActionHead < queuedKeyboardActions.length &&
      ((queuedKeyboardActionYieldModes[queuedKeyboardActionHead] &
            YIELD_BEFORE_ACTION) !== 0 ||
        processed >= KEYBOARD_ACTION_BATCH_LIMIT ||
        keyboardActionNow() - batchStartedAt >=
          KEYBOARD_ACTION_BATCH_BUDGET_MS)
    ) {
      keyboardActionBatchRunning = false;
      scheduleKeyboardActionTimer();
      return;
    }
  }
  resetConsumedKeyboardActions();
  keyboardActionBatchRunning = false;
}

function scheduleNextKeyboardAction() {
  if (
    queuedKeyboardActionTimer != null || keyboardActionMicrotaskScheduled ||
    keyboardActionBatchRunning ||
    pendingKeyboardActionCount() === 0
  ) {
    return;
  }
  const generation = keyboardActionQueueGeneration;
  if (
    (queuedKeyboardActionYieldModes[queuedKeyboardActionHead] &
      YIELD_BEFORE_ACTION) !== 0
  ) {
    scheduleKeyboardActionTimer();
    return;
  }
  keyboardActionMicrotaskScheduled = true;
  void Promise.resolve().then(() => {
    if (generation !== keyboardActionQueueGeneration) return;
    runKeyboardActionBatch();
  });
}

export function enqueueKeyboardAction(
  action: () => void,
  keyId?: string,
  gesture = "tap",
  touchStartedAt?: number,
) {
  const yieldMode = keyboardActionYieldMode(keyId);
  let diagnosticEnvelope: QueuedKeyboardActionDiagnosticEnvelope | null = null;
  if (keyboardActionDiagnosticsEnabled) {
    const enqueuedAt = keyboardActionNow();
    const resolvedKeyId = keyId || "unknown";
    const queueDepthAtEnqueue = pendingKeyboardActionCount();
    keyboardActionDiagnosticSequence += 1;
    const forceSampleAtEnqueue = isPriorityDiagnosticKey(resolvedKeyId) ||
      gesture !== "tap";
    diagnosticEnvelope = {
      keyId: resolvedKeyId,
      gesture,
      touchStartedAt,
      touchEndedAt: enqueuedAt,
      enqueuedAt,
      queueDepthAtEnqueue,
      sampleRequestedAtEnqueue: forceSampleAtEnqueue ||
        keyboardActionDiagnosticSequence %
              KEYBOARD_ACTION_DIAGNOSTIC_SAMPLE_INTERVAL === 0,
      forceSampleAtEnqueue,
    };
  }
  queuedKeyboardActions.push(action);
  queuedKeyboardActionYieldModes.push(yieldMode);
  if (diagnosticEnvelope) {
    queuedKeyboardActionDiagnostics[queuedKeyboardActions.length - 1] =
      diagnosticEnvelope;
  }
  scheduleNextKeyboardAction();
}

export function setKeyboardActionDiagnosticsEnabled(enabled: boolean) {
  if (enabled !== keyboardActionDiagnosticsEnabled) {
    keyboardActionDiagnosticSequence = 0;
  }
  keyboardActionDiagnosticsEnabled = enabled;
  if (!enabled) currentKeyboardActionDiagnosticContext = null;
}

export function getCurrentKeyboardActionDiagnosticContext() {
  return currentKeyboardActionDiagnosticContext;
}

export function keyboardActionDiagnosticTimestamp() {
  return keyboardActionDiagnosticsEnabled ? keyboardActionNow() : undefined;
}

export function clearQueuedKeyboardActions() {
  keyboardActionQueueGeneration += 1;
  keyboardActionMicrotaskScheduled = false;
  keyboardActionBatchRunning = false;
  if (queuedKeyboardActionTimer != null) {
    clearTimeout(queuedKeyboardActionTimer);
    queuedKeyboardActionTimer = null;
  }
  queuedKeyboardActions.length = 0;
  queuedKeyboardActionYieldModes.length = 0;
  queuedKeyboardActionDiagnostics.length = 0;
  queuedKeyboardActionHead = 0;
  currentKeyboardActionDiagnosticContext = null;
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

export function playConfiguredClick(settings: RimeKeyboardSettings) {
  if (settings.hapticEngineClicks) {
    if (!hapticEngineReady || !reusableHapticEngine) return;
    if (coreHapticsClickUnavailable) return;
    try {
      const player = makeClickPlayer();
      player?.start?.(0);
    } catch {
      coreHapticsClickUnavailable = true;
    }
    return;
  }
  if (!settings.inputClicks) return;
  const now = Date.now();
  if (now - lastSystemClickAt < SYSTEM_CLICK_MIN_INTERVAL_MS) return;
  lastSystemClickAt = now;
  try {
    CustomKeyboard.playInputClick();
  } catch {}
}

function coreHaptics(): CoreHapticsGlobals {
  const scope = globalThis as any;
  return {
    HapticEngine: scope.HapticEngine,
    HapticPattern: scope.HapticPattern,
    HapticEvent: scope.HapticEvent,
    HapticEventParameter: scope.HapticEventParameter,
  };
}

function hapticProfile(level: number) {
  const normalized = (clamp(level, HAPTIC_LEVEL_MIN, HAPTIC_LEVEL_MAX) -
    HAPTIC_LEVEL_MIN) /
    (HAPTIC_LEVEL_MAX - HAPTIC_LEVEL_MIN);
  return {
    intensity: 0.32 + normalized * 0.58,
    sharpness: 0.34 + normalized * 0.46,
  };
}

function hapticPlayerKey(level: number) {
  const profile = hapticProfile(level);
  const intensity = Math.round(profile.intensity * 20) / 20;
  const sharpness = Math.round(profile.sharpness * 20) / 20;
  return `${intensity}:${sharpness}`;
}

function makeTransientPlayer(level: number) {
  if (!reusableHapticEngine) return null;
  const constructors = coreHaptics();
  const {
    HapticPattern,
    HapticEvent,
    HapticEventParameter,
  } = constructors;
  if (!HapticPattern || !HapticEvent || !HapticEventParameter) return null;
  const key = hapticPlayerKey(level);
  const cached = reusableHapticPlayers.get(key);
  if (cached) {
    const player = cached.players[cached.nextIndex];
    cached.nextIndex = (cached.nextIndex + 1) % cached.players.length;
    return player;
  }
  const profile = hapticProfile(level);
  const pattern = new HapticPattern([
    new HapticEvent("hapticTransient", [
      new HapticEventParameter("hapticIntensity", profile.intensity),
      new HapticEventParameter("hapticSharpness", profile.sharpness),
    ], 0),
  ]);
  const players = Array.from(
    { length: HAPTIC_PLAYER_POOL_SIZE },
    () => reusableHapticEngine.makePlayer(pattern),
  );
  reusableHapticPlayers.set(key, { players, nextIndex: 1 });
  return players[0];
}

function makeClickPlayer() {
  if (!reusableHapticEngine || coreHapticsClickUnavailable) return null;
  const constructors = coreHaptics();
  const {
    HapticPattern,
    HapticEvent,
    HapticEventParameter,
    HapticEngine,
  } = constructors as CoreHapticsGlobals & { HapticEngine?: any };
  if (
    !HapticPattern || !HapticEvent || !HapticEventParameter ||
    HapticEngine?.supportsAudio === false
  ) {
    coreHapticsClickUnavailable = true;
    return null;
  }
  if (reusableClickPlayers) {
    const player = reusableClickPlayers.players[reusableClickPlayers.nextIndex];
    reusableClickPlayers.nextIndex = (reusableClickPlayers.nextIndex + 1) %
      reusableClickPlayers.players.length;
    return player;
  }
  try {
    const pattern = new HapticPattern([
      new HapticEvent(
        "audioContinuous",
        [
          new HapticEventParameter("audioVolume", 0.28),
          new HapticEventParameter("audioPitch", 0.18),
          new HapticEventParameter("attackTime", 0),
          new HapticEventParameter("decayTime", 0.012),
          new HapticEventParameter("releaseTime", 0.008),
        ],
        0,
        0.018,
      ),
    ]);
    const players = Array.from(
      { length: HAPTIC_PLAYER_POOL_SIZE },
      () => reusableHapticEngine.makePlayer(pattern),
    );
    reusableClickPlayers = { players, nextIndex: 1 };
    return players[0];
  } catch {
    coreHapticsClickUnavailable = true;
    return null;
  }
}

function resetCoreHaptics() {
  hapticEngineGeneration += 1;
  reusableHapticPlayers.clear();
  reusableClickPlayers = null;
  hapticEngineReady = false;
}

export function disposeConfiguredHaptics() {
  const engine = reusableHapticEngine;
  const pendingStart = hapticEngineStartPromise;
  reusableHapticEngine = null;
  resetCoreHaptics();
  hapticEngineStartPromise = null;
  if (!engine) return;
  try {
    engine.onStopped = undefined;
    engine.onReset = undefined;
  } catch {}
  // Native start, stop and disposal must finish in order across keyboard switches.
  const release = (async () => {
    try {
      await pendingStart;
    } catch {}
    try {
      await engine.stop?.();
    } catch {}
    try {
      engine.dispose?.();
    } catch {}
  })();
  hapticEngineReleasePromise = release;
  void release.then(() => {
    if (hapticEngineReleasePromise === release) {
      hapticEngineReleasePromise = null;
    }
  });
}

export function prepareConfiguredHaptics(settings: RimeKeyboardSettings) {
  if (
    (!settings.haptics && !settings.hapticEngineClicks) ||
    coreHapticsUnavailable
  ) {
    return;
  }
  if (hapticEngineReady || hapticEngineStartPromise) {
    return hapticEngineStartPromise ?? undefined;
  }
  const { HapticEngine } = coreHaptics();
  if (!HapticEngine) {
    return;
  }
  if (
    settings.haptics && HapticEngine.supportsHaptics === false &&
    (!settings.hapticEngineClicks || HapticEngine.supportsAudio === false)
  ) {
    coreHapticsUnavailable = true;
    return;
  }
  const generation = hapticEngineGeneration;
  const start = async () => {
    if (generation !== hapticEngineGeneration) return;
    let engine = reusableHapticEngine;
    try {
      if (!engine) {
        engine = new HapticEngine();
        reusableHapticEngine = engine;
        try {
          engine.autoShutdownEnabled = false;
        } catch {}
        try {
          engine.playsHapticsOnly = false;
        } catch {}
        try {
          engine.playsAudioOnly = false;
        } catch {}
        try {
          engine.isMutedForAudio = !settings.hapticEngineClicks;
        } catch {}
        engine.onStopped = () => {
          if (reusableHapticEngine !== engine) return;
          resetCoreHaptics();
        };
        engine.onReset = () => {
          if (reusableHapticEngine !== engine) return;
          resetCoreHaptics();
          const resetGeneration = hapticEngineGeneration;
          const restart = () => {
            if (
              reusableHapticEngine === engine &&
              hapticEngineGeneration === resetGeneration
            ) prepareConfiguredHaptics(settings);
          };
          if (hapticEngineStartPromise) {
            void hapticEngineStartPromise.then(restart);
          } else restart();
        };
      }
      await (engine.startAsync ? engine.startAsync() : engine.start());
      if (
        generation !== hapticEngineGeneration || reusableHapticEngine !== engine
      ) return;
      hapticEngineReady = true;
      if (settings.haptics) {
        makeTransientPlayer(settings.hapticLevel);
      }
      if (settings.hapticEngineClicks) makeClickPlayer();
    } catch {
      if (
        generation !== hapticEngineGeneration || reusableHapticEngine !== engine
      ) return;
      disposeConfiguredHaptics();
      coreHapticsUnavailable = true;
    }
  };
  const pendingStart: Promise<void> = (
    hapticEngineReleasePromise ? hapticEngineReleasePromise.then(start) : start()
  ).finally(() => {
    if (hapticEngineStartPromise === pendingStart) hapticEngineStartPromise = null;
  });
  hapticEngineStartPromise = pendingStart;
  return pendingStart;
}

export function playConfiguredHaptic(
  settings: RimeKeyboardSettings,
  level = settings.hapticLevel,
) {
  if (!settings.haptics) return;
  const { HapticEngine } = coreHaptics();
  if (coreHapticsUnavailable) return;
  if (HapticEngine) {
    prepareConfiguredHaptics(settings);
    if (coreHapticsUnavailable) return;
    if (!hapticEngineReady || !reusableHapticEngine) return;
    try {
      const player = makeTransientPlayer(level);
      player?.start?.(0);
      return;
    } catch {
      disposeConfiguredHaptics();
      return;
    }
  }
  try {
    const Haptics = (globalThis as any).Haptics;
    if (Haptics?.transient && Haptics.supportsHaptics !== false) {
      const profile = hapticProfile(level);
      void Haptics.transient(profile.intensity, profile.sharpness);
      return;
    }
  } catch {}
}

export function playPreparedConfiguredHaptic(
  settings: RimeKeyboardSettings,
  level = settings.hapticLevel,
) {
  if (!settings.haptics || coreHapticsUnavailable) return;
  if (!hapticEngineReady || !reusableHapticEngine) return;
  try {
    const player = makeTransientPlayer(level);
    player?.start?.(0);
  } catch {
    disposeConfiguredHaptics();
  }
}

export function hapticInterval(settings: RimeKeyboardSettings) {
  const normalized =
    (clamp(settings.hapticLevel, HAPTIC_LEVEL_MIN, HAPTIC_LEVEL_MAX) -
      HAPTIC_LEVEL_MIN) /
    (HAPTIC_LEVEL_MAX - HAPTIC_LEVEL_MIN);
  return Math.round(130 - normalized * 100);
}

export function dragDirection(
  details: any,
  threshold = 16,
): "up" | "down" | "left" | "right" | null {
  const dx = Number(details?.translation?.width ?? 0);
  const dy = Number(details?.translation?.height ?? 0);
  if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) return null;
  if (Math.abs(dy) >= Math.abs(dx)) return dy < 0 ? "up" : "down";
  return dx < 0 ? "left" : "right";
}

export function isBackspaceLongPressDrag(details: any) {
  const dx = Math.abs(Number(details?.translation?.width ?? 0));
  const dy = Math.abs(Number(details?.translation?.height ?? 0));
  return dx >= 24 || dy >= 24;
}

export type TouchIntentState =
  | "idle"
  | "pending"
  | "longpress_locked"
  | "swipe_locked"
  | "tap_locked";

export function createTouchIntentMachine(options: {
  longPressDuration?: number | (() => number);
  swipeTriggerDistance?: number | (() => number);
  safetyReleaseDelay?: number | (() => number);
  cancelPendingOnSafetyRelease?: boolean;
  longPressSafetyReleaseDelay?: number | null | (() => number | null | undefined);
  isLongPressEnabled?: () => boolean;
  shouldCancelLongPress?: (details: any) => boolean;
  onTouchStart?: () => void;
  onTouchEnd?: () => void;
  onLongPress?: () => void;
  onLongPressEnd?: () => void;
  onLongPressMove?: (details: any) => void;
  onSwipeStart?: () => void;
  onResolveSwipe?: (
    direction: "up" | "down" | "left" | "right",
    details: any,
  ) => boolean;
  onPress?: () => void;
}) {
  let state: TouchIntentState = "idle";
  let latestDetails: any = null;
  let longPressTimer: any = null;
  let longPressActivationTimer: any = null;
  // A queued callback may outlive its touch. Other fingers and diagnostics
  // must never invalidate a hold on this machine.
  let touchGeneration = 0;
  let safetyTimer: any = null;

  function clearLongPressTimer() {
    if (longPressTimer != null) clearTimeout(longPressTimer);
    if (longPressActivationTimer != null) {
      clearTimeout(longPressActivationTimer);
    }
    longPressTimer = null;
    longPressActivationTimer = null;
  }

  function clearSafetyTimer() {
    if (safetyTimer != null) clearTimeout(safetyTimer);
    safetyTimer = null;
  }

  function reset() {
    clearLongPressTimer();
    clearSafetyTimer();
    latestDetails = null;
    state = "idle";
  }

  function finishLifecycle(
    invokeTouchEnd: boolean,
    invokeLongPressEnd: boolean,
  ) {
    try {
      if (invokeLongPressEnd) options.onLongPressEnd?.();
    } finally {
      try {
        if (invokeTouchEnd) options.onTouchEnd?.();
      } finally {
        reset();
      }
    }
  }

  function isLongPressEnabled() {
    return options.isLongPressEnabled ? options.isLongPressEnabled() : true;
  }

  function shouldCancelLongPress(details: any) {
    return options.shouldCancelLongPress
      ? options.shouldCancelLongPress(details)
      : false;
  }

  function resolvePendingIntent(details: any) {
    const swipeTriggerDistance =
      typeof options.swipeTriggerDistance === "function"
        ? options.swipeTriggerDistance()
        : options.swipeTriggerDistance;
    const direction = dragDirection(details, swipeTriggerDistance);
    if (direction) {
      state = "swipe_locked";
      options.onSwipeStart?.();
      if (options.onResolveSwipe?.(direction, details)) return;
    }
    state = "tap_locked";
    options.onPress?.();
  }

  function scheduleSafetyRelease(delay: number) {
    clearSafetyTimer();
    const generation = touchGeneration;
    safetyTimer = setTimeout(() => {
      if (generation !== touchGeneration) return;
      if (state !== "pending" && state !== "longpress_locked") return;
      if (state === "pending" && options.cancelPendingOnSafetyRelease) {
        finishLifecycle(true, false);
        return;
      }
      settleCurrentIntent(latestDetails);
    }, delay);
  }

  function scheduleLongPress() {
    clearLongPressTimer();
    if (!options.onLongPress || isLongPressEnabled() === false) return;
    const duration = typeof options.longPressDuration === "function"
      ? options.longPressDuration()
      : options.longPressDuration;
    const generation = touchGeneration;
    longPressTimer = setTimeout(() => {
      if (generation !== touchGeneration) return;
      longPressTimer = null;
      if (state !== "pending") return;
      if (isLongPressEnabled() === false) return;
      if (latestDetails && shouldCancelLongPress(latestDetails)) return;
      // Let an already queued touch-end event cancel this after a synchronous
      // engine operation has delayed gesture delivery.
      longPressActivationTimer = setTimeout(() => {
        if (generation !== touchGeneration) return;
        longPressActivationTimer = null;
        if (state !== "pending" || isLongPressEnabled() === false) return;
        if (latestDetails && shouldCancelLongPress(latestDetails)) return;
        state = "longpress_locked";
        try {
          options.onLongPress?.();
        } finally {
          const longPressSafetyDelay =
            typeof options.longPressSafetyReleaseDelay === "function"
              ? options.longPressSafetyReleaseDelay()
              : options.longPressSafetyReleaseDelay;
          clearSafetyTimer();
          if (longPressSafetyDelay !== null) {
            scheduleSafetyRelease(longPressSafetyDelay ?? 2600);
          }
        }
      }, 0);
    }, duration ?? 360);
  }

  function settleCurrentIntent(details: any) {
    latestDetails = details;
    clearLongPressTimer();
    clearSafetyTimer();
    if (state === "longpress_locked") {
      finishLifecycle(true, true);
      return;
    }
    if (state !== "pending") {
      reset();
      return;
    }
    try {
      resolvePendingIntent(details);
    } finally {
      finishLifecycle(true, false);
    }
  }

  return {
    getState() {
      return state;
    },
    start() {
      if (state !== "idle") return;
      state = "pending";
      touchGeneration += 1;
      try {
        options.onTouchStart?.();
        const safetyDelay = typeof options.safetyReleaseDelay === "function"
          ? options.safetyReleaseDelay()
          : options.safetyReleaseDelay;
        scheduleSafetyRelease(safetyDelay ?? 1500);
        scheduleLongPress();
      } catch (error) {
        finishLifecycle(true, false);
        throw error;
      }
    },
    update(details: any) {
      if (state !== "pending" && state !== "longpress_locked") return;
      latestDetails = details;
      if (state === "longpress_locked") {
        options.onLongPressMove?.(details);
        return;
      }
      if (shouldCancelLongPress(details)) {
        clearLongPressTimer();
      }
    },
    end(details: any) {
      settleCurrentIntent(details);
    },
    settle() {
      settleCurrentIntent(latestDetails);
    },
    cancel(opts?: { invokeTouchEnd?: boolean; invokeLongPressEnd?: boolean }) {
      const wasPending = state === "pending";
      const wasLongPress = state === "longpress_locked";
      clearLongPressTimer();
      clearSafetyTimer();
      finishLifecycle(
        (wasPending || wasLongPress) && opts?.invokeTouchEnd === true,
        wasLongPress && opts?.invokeLongPressEnd === true,
      );
    },
    dispose() {
      this.cancel({ invokeTouchEnd: true, invokeLongPressEnd: true });
    },
  };
}

export function nearestHitTarget(
  x: number,
  y: number,
  targets: KeyHitTarget[],
) {
  let best: KeyHitTarget | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  const fallbackThreshold = 3;
  const fallbackThresholdSquared = fallbackThreshold * fallbackThreshold;
  for (const target of targets) {
    const hasVerticalFrame = target.y != null && target.height != null;
    const withinX = x >= target.x && x <= target.x + target.width;
    const withinY = !hasVerticalFrame ||
      (y >= target.y! && y <= target.y! + target.height!);
    if (withinX && withinY) return target;

    const dx = x < target.x
      ? target.x - x
      : (x > target.x + target.width ? x - target.x - target.width : 0);
    let dy = 0;
    if (hasVerticalFrame) {
      const targetY = target.y!;
      const targetHeight = target.height!;
      dy = y < targetY
        ? targetY - y
        : (y > targetY + targetHeight ? y - targetY - targetHeight : 0);
    }
    const distance = dx * dx + dy * dy;
    if (
      distance < bestDistance ||
      (distance === bestDistance && target.width > (best?.width ?? 0))
    ) {
      best = target;
      bestDistance = distance;
    }
  }
  return bestDistance <= fallbackThresholdSquared ? best : null;
}

function graphemeSegments(text: string) {
  if (typeof Intl === "undefined" || typeof Intl.Segmenter !== "function") {
    return null;
  }
  cachedGraphemeSegmenter ??= new Intl.Segmenter(undefined, {
    granularity: "grapheme",
  });
  return cachedGraphemeSegmenter.segment(text);
}

const needsSegmentation = /[^\x20-\x7e\u3400-\u9fff]/;

// A single visible step can span several UTF-16 units in the host document.
export function adjacentGraphemeLength(text: string, direction: -1 | 1) {
  if (text.length < 2) return text.length;
  const index = direction < 0 ? text.length - 1 : 0;
  if (
    !needsSegmentation.test(text[index]) &&
    !needsSegmentation.test(text[index + direction])
  ) return 1;
  const edge = graphemeSegments(text)?.containing?.(index);
  if (edge) return edge.segment.length;
  // Without Intl.Segmenter, still avoid splitting a surrogate pair.
  return text.codePointAt(direction < 0 ? text.length - 2 : 0)! > 0xffff ? 2 : 1;
}

// deleteBackward consumes one character, not one UTF-16 unit.
export function graphemeCount(text: string) {
  if (!needsSegmentation.test(text)) return text.length;
  let count = 0;
  for (const _ of graphemeSegments(text) ?? text) count += 1;
  return count;
}

export function estimatedTextWidth(
  text: string,
  fontSize: number,
  fallbackCharWidth: number,
) {
  let total = 0;
  const graphemes = graphemeSegments(text);
  const segments = graphemes
    ? Array.from(graphemes, (item) => item.segment)
    : Array.from(text);
  for (const segment of segments) {
    if (
      /\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator}/u
        .test(segment)
    ) {
      total += fontSize * 1.2;
    } else if (/[\u3000-\u303f\uff01-\uff60\uffe0-\uffe6]/.test(segment)) {
      total += fontSize * 0.96;
    } else if (/[\u4e00-\u9fff\u3400-\u4dbf]/.test(segment)) {
      total += fontSize * 0.95;
    } else if (/[A-Z]/.test(segment)) total += fontSize * 0.64;
    else if (/[0-9]/.test(segment)) total += fontSize * 0.58;
    else if (/[mwMW]/.test(segment)) total += fontSize * 0.78;
    else if (/[a-z]/.test(segment)) total += fontSize * 0.56;
    else if (/\p{Script=Latin}/u.test(segment)) total += fontSize * 0.58;
    else if (/[,.;:!'"`|/\\()[\]{}<>~@#$%^&*_+=?-]/.test(segment)) {
      total += fontSize * 0.42;
    } else if (/\s/.test(segment)) total += fontSize * 0.36;
    else total += Math.max(fallbackCharWidth, fontSize * 0.58);
  }
  return total;
}
