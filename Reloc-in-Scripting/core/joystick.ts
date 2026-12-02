/**
 * 虚拟摇杆驱动器（移植自 Reukix/Reloc v1.0.7 `JoystickDriver.swift`）
 *
 * 在会话 NMEA 循环中按单调时间推进：支持实时推杆幅度/方向、锁定航向后台巡航、
 * 平滑加减速、拟真航向抖动与海拔微噪声，静止时可叠加微漂移。
 */
import type { TargetLocation } from "../types";
import { CoordinateTransform } from "./nmea";
import { RouteGeometry, monotonicSeconds } from "./trajectory";

export interface JoystickProgress {
  currentLocation: TargetLocation;
  traveledMeters: number;
  currentSpeedMps: number;
  headingDegrees: number;
  isMoving: boolean;
  isCruiseLocked: boolean;
  isWaitingForStartLock: boolean;
}

/** 摇杆 4 档快捷速度（km/h） */
export const JOYSTICK_SPEED_PRESETS: { title: string; icon: string; kmh: number }[] = [
  { title: "步行", icon: "figure.walk", kmh: 5 },
  { title: "跑步", icon: "figure.run", kmh: 10 },
  { title: "骑行", icon: "bicycle", kmh: 20 },
  { title: "驾车", icon: "car.fill", kmh: 50 },
];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export class JoystickDriver {
  private lat: number;
  private lon: number;
  private alt: number;
  private maxSpeedMps: number;
  private realisticMotionEnabled: boolean;

  private stickMagnitude = 0;
  private headingDegrees = 0;
  private cruiseLocked = false;
  private isWaitingForStartLock: boolean;

  private currentSpeedMps = 0;
  private traveledMeters = 0;
  private lastAdvanceTime: number | null = null;
  private elapsedMovingTime = 0;
  private altitudeNoiseMeters = 0;
  private lastEmitted: TargetLocation;

  constructor(opts: {
    initialLocation: TargetLocation;
    maxSpeedMps: number;
    realisticMotionEnabled?: boolean;
    waitForStartLock?: boolean;
  }) {
    this.lat = opts.initialLocation.latitude;
    this.lon = opts.initialLocation.longitude;
    this.alt = opts.initialLocation.altitude;
    this.maxSpeedMps = clamp(opts.maxSpeedMps, 0.3, 50);
    this.realisticMotionEnabled = opts.realisticMotionEnabled ?? true;
    this.isWaitingForStartLock = opts.waitForStartLock ?? true;
    this.lastEmitted = { ...opts.initialLocation, speedKnots: 0, courseDegrees: 0 };
  }

  currentTargetLocation(): TargetLocation {
    return this.lastEmitted;
  }

  initialProgress(): JoystickProgress {
    return this.makeProgress(this.lastEmitted);
  }

  isWaitingForLock(): boolean {
    return this.isWaitingForStartLock;
  }

  isActivelyMoving(): boolean {
    return !this.isWaitingForStartLock && (this.cruiseLocked || this.stickMagnitude > 0.04 || this.currentSpeedMps > 0.05);
  }

  releaseStartLock(now = monotonicSeconds()): boolean {
    if (!this.isWaitingForStartLock) return false;
    this.isWaitingForStartLock = false;
    this.lastAdvanceTime = now;
    return true;
  }

  holdForRelock(): boolean {
    const changed = !this.isWaitingForStartLock;
    this.isWaitingForStartLock = true;
    this.currentSpeedMps = 0;
    return changed;
  }

  /**
   * 更新推杆幅度（0…1）与真北航向（0 = 北，90 = 东）。
   * 由静止转为运动时返回 true，便于会话立即唤醒发送。
   */
  setInput(magnitude: number, headingDegrees: number | null): boolean {
    const wasIdle = !this.cruiseLocked && this.stickMagnitude <= 0.04;
    const mag = clamp(magnitude, 0, 1);
    this.stickMagnitude = mag;
    if (headingDegrees != null && Number.isFinite(headingDegrees)) {
      this.headingDegrees = ((headingDegrees % 360) + 360) % 360;
    }
    return wasIdle && (this.cruiseLocked || mag > 0.04);
  }

  setHeading(deg: number): void {
    if (Number.isFinite(deg)) this.headingDegrees = ((deg % 360) + 360) % 360;
  }

  setMaxSpeed(mps: number): void {
    this.maxSpeedMps = clamp(mps, 0.3, 50);
  }

  setCruiseLocked(locked: boolean): void {
    this.cruiseLocked = locked;
  }

  get cruise(): boolean {
    return this.cruiseLocked;
  }

  setRealisticMotionEnabled(enabled: boolean): void {
    this.realisticMotionEnabled = enabled;
    if (!enabled) this.altitudeNoiseMeters = 0;
  }

  updateAltitude(altitude: number): void {
    if (Number.isFinite(altitude)) this.alt = clamp(altitude, -500, 50_000);
  }

  /** 直接跳到新坐标（保留速度、航向设置） */
  teleport(lat: number, lon: number, alt?: number): void {
    this.lat = lat;
    this.lon = lon;
    if (alt != null && Number.isFinite(alt)) this.alt = alt;
  }

  advance(now: number, stationaryJitter: boolean): { location: TargetLocation; progress: JoystickProgress } {
    const dt = this.lastAdvanceTime != null ? clamp(now - this.lastAdvanceTime, 0, 3) : 0;
    this.lastAdvanceTime = now;

    if (this.isWaitingForStartLock) {
      this.currentSpeedMps = 0;
      let loc: TargetLocation = { latitude: this.lat, longitude: this.lon, altitude: this.alt, speedKnots: 0, courseDegrees: 0 };
      if (stationaryJitter) loc = CoordinateTransform.applyMicroJitter(loc);
      this.lastEmitted = loc;
      return { location: loc, progress: this.makeProgress(loc) };
    }

    const effMag = this.cruiseLocked ? Math.max(this.stickMagnitude, 1) : this.stickMagnitude > 0.04 ? this.stickMagnitude : 0;
    let desired = this.maxSpeedMps * effMag;
    if (desired > 0.05 && this.realisticMotionEnabled) {
      desired = Math.max(0.25, desired * (1 + Math.sin(this.elapsedMovingTime * 0.27) * 0.045));
    }
    if (dt > 0) {
      const accel = Math.max(1.8, this.maxSpeedMps * 0.85);
      const decel = Math.max(3.0, this.maxSpeedMps * 1.4);
      if (desired > this.currentSpeedMps) this.currentSpeedMps = Math.min(desired, this.currentSpeedMps + accel * dt);
      else this.currentSpeedMps = Math.max(desired, this.currentSpeedMps - decel * dt);
    }
    if (this.currentSpeedMps < 0.04 && effMag <= 0.04) this.currentSpeedMps = 0;

    const step = this.currentSpeedMps * dt;
    let emittedHeading = this.headingDegrees;
    if (step > 0.001) {
      this.elapsedMovingTime += dt;
      let h = this.headingDegrees;
      if (this.realisticMotionEnabled) h = (h + (Math.random() * 3.6 - 1.8) + 360) % 360;
      emittedHeading = h;
      const moved = RouteGeometry.offset(this.lat, this.lon, step, h);
      this.lat = moved.latitude;
      this.lon = moved.longitude;
      this.traveledMeters += step;
      if (this.realisticMotionEnabled) {
        this.altitudeNoiseMeters = clamp(this.altitudeNoiseMeters * 0.85 + (Math.random() * 0.16 - 0.08), -0.4, 0.4);
      }
    }

    const moving = this.currentSpeedMps >= 0.05;
    let loc: TargetLocation = {
      latitude: this.lat,
      longitude: this.lon,
      altitude: clamp(this.alt + (moving && this.realisticMotionEnabled ? this.altitudeNoiseMeters : 0), -500, 50_000),
      speedKnots: moving ? this.currentSpeedMps * RouteGeometry.mpsToKnots : 0,
      courseDegrees: moving ? emittedHeading : 0,
    };
    if (!moving && stationaryJitter) loc = CoordinateTransform.applyMicroJitter(loc);
    this.lastEmitted = loc;
    return { location: loc, progress: this.makeProgress(loc) };
  }

  private makeProgress(location: TargetLocation): JoystickProgress {
    return {
      currentLocation: location,
      traveledMeters: this.traveledMeters,
      currentSpeedMps: this.currentSpeedMps,
      headingDegrees: this.headingDegrees,
      isMoving: this.currentSpeedMps >= 0.05,
      isCruiseLocked: this.cruiseLocked,
      isWaitingForStartLock: this.isWaitingForStartLock,
    };
  }
}
