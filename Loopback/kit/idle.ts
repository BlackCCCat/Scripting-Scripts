import type { KeepAliveMode } from "../utils/keepalive";

// Each tunnel owns a fresh idle window. The bridge tracks how long all
// channels have been closed, including channels with no recent byte traffic.
export const idleOptions = [1, 3, 5, 10] as const;
type Minutes = typeof idleOptions[number];
export type IdleSettings = { enabled: boolean; minutes: Minutes; keepAlive: boolean; keepAliveMode: KeepAliveMode };
const key = "loopback.idle.v1";

export function idleMinutes(value: unknown): Minutes {
  return idleOptions.find(n => n === value) ?? 1;
}

export function loadIdleSettings(): IdleSettings {
  const saved = Storage.get<Partial<IdleSettings>>(key);
  return {
    enabled: saved?.enabled === true,
    minutes: idleMinutes(saved?.minutes),
    keepAlive: saved?.keepAlive === true,
    keepAliveMode: saved?.keepAliveMode === "audio" ? "audio" : "location",
  };
}

export function saveIdleSettings(settings: IdleSettings) {
  Storage.set(key, settings);
}

type Tunnel = { idleForMs(): Promise<number | null> };
type Clock = {
  now(): number;
  schedule(fn: () => void, ms: number): number;
  cancel(id: number): void;
};

// A single deadline, with local rechecks only if a channel is still in use.
// Returning to the UI or starting work invalidates any in-flight idle query.
export class IdleDeadline<T extends Tunnel> {
  private start = 0;
  private timer?: number;
  private generation = 0;
  private target?: T;
  private duration = 0;

  constructor(
    private readonly finish: (session: T) => void,
    private readonly clock: Clock = {
      now: () => Date.now(),
      schedule: (fn, ms) => setTimeout(fn, ms),
      cancel: id => clearTimeout(id),
    },
  ) {}

  update(session: T | undefined, minutes: Minutes) {
    const duration = minutes * 60000;
    if (this.target === session && this.duration === duration) return;
    this.generation++;
    this.target = session;
    this.duration = duration;
    this.start = this.clock.now();
    if (this.timer !== undefined) this.clock.cancel(this.timer);
    this.timer = undefined;
    if (session) this.arm(duration);
  }

  private arm(ms: number) {
    const version = this.generation;
    this.timer = this.clock.schedule(() => {
      if (!this.target || version !== this.generation) return;
      this.timer = undefined;
      void this.check(this.target, version);
    }, ms);
  }

  private async check(session: T, version: number) {
    const remaining = this.duration - (this.clock.now() - this.start);
    if (remaining > 0) return this.arm(Math.min(this.duration, remaining));
    let idle: number | null;
    try { idle = await session.idleForMs(); }
    catch { idle = null; } // Unknown usage must not end a live transfer.
    if (version !== this.generation) return;
    if (idle === null) return this.arm(15000);
    if (idle < this.duration) return this.arm(this.duration - idle);
    this.finish(session);
  }

  // Read-only status requests should defer closing, without starting a new window.
  defer() {
    if (this.target && this.timer === undefined) this.arm(1000);
  }
}
