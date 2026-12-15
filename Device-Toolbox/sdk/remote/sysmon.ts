import type { SysmonSample, MemoryBreakdown, DeviceSession } from "rsd-sdk"
import { tr } from "../../core/i18n"
import type { DeviceSession as Owner } from "../../kit/session"
import { monitorSystem as collect, type SystemSample } from "../../kit/sysmon"
import { api } from "../runtime"
import { sdkSession, sessionOwner } from "../session"

export type PerformanceSample = SysmonSample

export function memoryPercent(memory: MemoryBreakdown | null): number | null {
  return api.sysmonMemoryPercent(memory)
}

interface Subscription<T> {
  signal: AbortSignal
  onSample: (sample: T) => void
}

interface Listener {
  receive: (sample: SystemSample) => void
  finish: (error?: unknown) => void
}

interface Feed {
  controller: AbortController
  listeners: Set<Listener>
  done: Promise<void>
}

// A page may close its SDK handle while another one is still listening.
// Only the feed owns the sampling stream, scoped to this Loopback connection.
const feeds = new WeakMap<Owner, Feed>()

function startFeed(owner: Owner): Feed {
  const session = sdkSession(owner)
  const controller = new AbortController()
  const listeners = new Set<Listener>()
  function finish(error?: unknown) {
    if (feeds.get(owner)?.controller === controller) feeds.delete(owner)
    for (const listener of listeners) listener.finish(error)
  }
  const done = collect(session, {
    signal: controller.signal,
    onSample(sample) {
      for (const listener of listeners) listener.receive(sample)
    },
  }).finally(() => session.close()).then(() => finish(), finish)
  const feed = { controller, listeners, done }
  feeds.set(owner, feed)
  return feed
}

export async function observePerformance(owner: Owner, { signal, onSample }: Subscription<SystemSample>) {
  if (signal.aborted) return
  const feed = feeds.get(owner) ?? startFeed(owner)
  return new Promise<void>((resolve, reject) => {
    const cancel = () => listener.finish()
    const listener: Listener = {
      receive(sample) {
        try { onSample(sample) } catch (error) { listener.finish(error) }
      },
      finish(error) {
        signal.removeEventListener("abort", cancel)
        feed.listeners.delete(listener)
        if (!feed.listeners.size && feeds.get(owner) === feed) {
          feeds.delete(owner)
          feed.controller.abort()
          if (error === undefined) return resolve(feed.done)
        }
        if (error === undefined) resolve()
        else reject(error)
      },
    }
    feed.listeners.add(listener)
    signal.addEventListener("abort", cancel)
  })
}

export function monitorProcesses(session: DeviceSession, options: Subscription<SystemSample>) {
  return observePerformance(sessionOwner(session), options)
}

export function monitorSystem(session: DeviceSession, options: Subscription<PerformanceSample> & {
  onStatus?: (message: string) => void
}) {
  let previous: PerformanceSample | undefined
  options.onStatus?.(tr("等待第一帧采样…"))
  return monitorProcesses(session, {
    signal: options.signal,
    onSample({ performance: delta }) {
      if (!delta) return
      previous = {
        at: delta.at,
        cpuPercent: delta.cpuPercent ?? previous?.cpuPercent ?? null,
        cpuScope: delta.cpuPercent === null ? previous?.cpuScope ?? "device" : delta.cpuScope,
        memory: delta.memory ?? previous?.memory ?? null,
      }
      options.onSample(previous)
    },
  })
}
