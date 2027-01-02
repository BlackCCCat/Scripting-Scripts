// Loopback 持有共享隧道，WLOC 只管理本次定位的 DTX 连接和客户端句柄。
import { Script } from "scripting";
import { attachLoopbackTunnel } from "./loopback";
import { connectionName, requestLoopback } from "./loopback_access";
import { debugLog, describeError } from "./debug";
import { DtxConnection } from "./dtx";
import { LocationSimulation, validateCoordinate } from "./location";
import { driftCoordinate, nextDrift, type DriftFix, type DriftState } from "./drift";
import type { Coordinate } from "../types";
import type { MovementMode } from "./movement";

/** 位置下发的心跳间隔，与 wloc 的 4 秒一致：设备久不收就会把会话收掉。 */
const KEEPALIVE_INTERVAL = 4000;
/*
  心跳连续失败多少次才判定会话真的断了。
  4 秒一拍 × 4 = 16 秒宽限，足够跨过关飞行模式、WiFi 转蜂窝这类网络切换；
  真断了也就多等十几秒，比动不动拆隧道重建划算得多。
*/
const KEEPALIVE_MAX_MISSES = 4;

export type StatusReporter = (message: string) => void;

export interface LocationSessionHandle {
  update(latitude: number, longitude: number, mode?: MovementMode): Promise<void>;
  setDriftRadius(radius: number): Promise<void>;
  setKeepAlive(enabled: boolean): void;
  stop(): Promise<void>;
}

/**
 * 催系统重新定位一次。
 *
 * `stopLocationSimulation` 发出去之后，设备其实已经不再模拟了，但 CoreLocation
 * 仍会把上一次的坐标当作「最近已知位置」返回，直到有人发起新的定位请求——
 * 所以常见的现象是「必须打开地图 App 才看到位置变回来」。这里主动强制请求一次，
 * 把那一步省掉。
 */
async function nudgeRealLocation(): Promise<void> {
  try {
    await Location.requestCurrent({ forceRequest: true });
    debugLog("dvt", "已强制重新定位，真实位置应随即生效");
  } catch (error) {
    // 没权限或一时取不到都无所谓，这只是催系统刷新缓存。
    debugLog("dvt", "强制重新定位失败（不影响已发出的停止指令）", describeError(error));
  }
}

async function openLoopbackLocation(log: StatusReporter) {
  log("正在连接 Loopback…");
  const status = await requestLoopback("ensureTunnel");
  if (status.status === "not_paired") throw new Error("请先在 Loopback 中完成设备配对。");
  if (!status.ready) throw new Error(status.message || "Loopback 隧道未就绪，请检查 Loopback 的连接状态。");
  if (status.backend !== "python") {
    const granted = await Script.requestAccess({
      localDevVPN: "复用 Loopback 的原生隧道，设置、更新和恢复设备位置。",
    });
    if (!granted.includes("localDevVPN")) throw new Error("请允许 WLOC 使用本机开发 VPN，以复用 Loopback 的原生连接。");
  }
  log(`通过 ${connectionName(status)} 打开定位服务…`);
  const tunnel = await attachLoopbackTunnel(status);
  if (!tunnel) throw new Error("Loopback 隧道已结束，请重试。");
  let dtx: DtxConnection | undefined;
  const teardown = async () => {
    try { await dtx?.close(); } finally { await tunnel.close(); }
  };
  try {
    const service = (await tunnel.listServices()).find(item => item.name === "com.apple.instruments.dtservicehub");
    if (!service) throw new Error("未找到 Instruments 定位服务，请检查开发者模式和开发者镜像。");
    dtx = new DtxConnection(await tunnel.connect({ port: service.port }));
    const simulation = await LocationSimulation.open(dtx);
    return { simulation, teardown };
  } catch (error) {
    await teardown().catch(() => undefined);
    throw error;
  }
}

interface SessionOptions extends Coordinate {
  driftRadius?: number;
  onDrift?: (fix: DriftFix | null) => void;
  /** 是否按心跳持续重发坐标，默认开启。 */
  keepAlive?: boolean;
  onStatus?: StatusReporter;
  onFailure?: (message: string) => void;
}

export async function startLocationSession(options: SessionOptions): Promise<LocationSessionHandle> {
  const log = options.onStatus ?? (() => {});
  const channel = await openLoopbackLocation(log);
  try {
    log("下发坐标…");
    return await createHandle(channel, options);
  } catch (error) {
    await channel.teardown().catch(() => undefined);
    throw error;
  }
}

export async function restoreRealLocation(options: {
  onStatus?: StatusReporter;
} = {}): Promise<void> {
  const log = options.onStatus ?? (() => {});
  const channel = await openLoopbackLocation(log);

  try {
    log("发送停止指令…");
    await channel.simulation.clear();
    debugLog("dvt", "已发送 stopLocationSimulation");
  } finally {
    await channel.teardown().catch(() => undefined);
    await nudgeRealLocation();
  }
}

async function createHandle(
  channel: Awaited<ReturnType<typeof openLoopbackLocation>>,
  options: SessionOptions,
): Promise<LocationSessionHandle> {
  let center: Coordinate = { latitude: options.latitude, longitude: options.longitude };
  let radius = options.driftRadius ?? 0;
  let drift: DriftState | null = null;
  let stopped = false;

  // 首次定位、移动、心跳和修改半径都在同一条串行路径上提交。
  async function send(target = center, mode?: MovementMode, heartbeat = false) {
    if (stopped) throw new Error("定位会话已结束");
    // 在球面换算前拒绝越界输入，避免经度归一化掩盖非法目标。
    validateCoordinate(target.latitude, target.longitude);
    // 移动定时器刚发过位置时，心跳只重发，避免叠加一次定点噪声。
    const now = Date.now();
    const repeat = heartbeat && drift?.radius === radius && now >= drift.time && now - drift.time < 1000;
    const candidate = repeat ? drift : nextDrift(drift, radius, mode, now);
    const point = driftCoordinate(target, candidate);
    await channel.simulation.set(point.latitude, point.longitude);
    if (stopped) return;
    center = target;
    const changed = candidate !== drift;
    drift = candidate;
    if (changed) {
      try {
        options.onDrift?.(candidate ? {
          coordinate: point,
          east: candidate.east,
          north: candidate.north,
          radius: candidate.radius,
          offsetMetres: Math.hypot(candidate.east, candidate.north),
        } : null);
      } catch (error) {
        debugLog("ui", "刷新漂移位置失败", describeError(error));
      }
    }
  }

  await send();
  debugLog("dvt", "初始坐标已下发");

  // DTX 连接同时只允许一个待完成读写，所有调用串成一条链。
  let queue: Promise<unknown> = Promise.resolve();
  let keepalive: ReturnType<typeof setInterval> | null = null;

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = queue.then(task, task);
    queue = result.catch(() => undefined);
    return result;
  }

  async function shutdown(): Promise<void> {
    setKeepAlive(false);
    await channel.teardown().catch(() => undefined);

    // 连接一断，设备侧的模拟就结束了；再催一次定位，免得界面上仍显示旧坐标。
    await nudgeRealLocation();
  }

  function setKeepAlive(enabled: boolean) {
    if (!enabled) {
      if (keepalive !== null) clearInterval(keepalive);
      keepalive = null;
      return;
    }
    if (keepalive !== null || stopped) return;
    // 网络切换可能短暂打断心跳，连续失败后再关闭本次定位连接。
    let misses = 0;
    /*
      上一拍没落地就跳过这一拍。

      `enqueue` 是串行队列，而设备不回包时单个任务要等满 15 秒。没有这道闸的话，
      4 秒一拍会不断往队列里堆，排在后面的拍一个接一个地超时——「连续失败 4 次」
      于是可能要攒上一分钟，掉线判定被拖得毫无意义。移动中更糟：每 0.5 秒还有
      一个坐标在排队，心跳挤在它们后面。
    */
    let beating = false;
    const timer = setInterval(() => {
      if (stopped || beating || keepalive !== timer) return;
      beating = true;
      void enqueue(async () => {
        if (!stopped && keepalive === timer) await send(center, undefined, true);
      })
        .then(() => {
          if (misses > 0) {
            debugLog("dvt", `心跳恢复（此前连续失败 ${misses} 次）`);
            misses = 0;
          }
        })
        .catch(async (error) => {
          if (stopped || keepalive !== timer) return;
          misses += 1;
          if (misses < KEEPALIVE_MAX_MISSES) {
            debugLog(
              "dvt",
              `心跳第 ${misses} 次失败，隧道未关，等下一拍：${describeError(error)}`,
            );
            return;
          }
          stopped = true;
          await shutdown();
          options.onFailure?.(
            `定位会话已中断：${error instanceof Error ? error.message : String(error)}`,
          );
        })
        // 成败都要放闸，否则一次失败之后心跳就彻底不再发了。
        .finally(() => {
          beating = false;
        });
    }, KEEPALIVE_INTERVAL);
    keepalive = timer;
  }
  setKeepAlive(options.keepAlive !== false);

  return {
    setKeepAlive,
    update(latitude, longitude, mode) {
      return enqueue(() => send({ latitude, longitude }, mode));
    },
    setDriftRadius(nextRadius) {
      radius = nextRadius;
      // 快速切换多档时只应用当前选择。取队列执行时最后一次确认的中心点。
      return enqueue(async () => {
        if (stopped || radius !== nextRadius || (drift?.radius ?? 0) === radius) return;
        await send();
      });
    },
    async stop(): Promise<void> {
      if (stopped) return;
      stopped = true;
      setKeepAlive(false);
      try {
        await enqueue(() => channel.simulation.clear());
      } finally {
        await shutdown();
      }
    },
  };
}
