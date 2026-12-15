// Per-process rows use the same SDK DTX transport as the CPU and memory dashboard.
import type { DeviceSession, DtxConnection, SysmonSampleDelta } from "rsd-sdk";
import { api } from "../sdk/runtime";
import { debugMessage, describeError } from "../core/debug";
import type { PlistValue } from "../core/bplist";
import { isPlistDict } from "./plist";
import { asNumber } from "./services";
import { processInfo, type ProcessInfo, type ProcessSample } from "./processes";

/** 想要的进程字段，按偏好排；设备不支持的会被过滤掉。 */
const WANTED_PROC_ATTRS = ["pid", "cpuUsage", "physFootprint", "memResidentSize", "memVirtualSize"];
/** 想要的系统字段。 */
const WANTED_SYS_ATTRS = ["physMemSize", "vmFreeCount", "vmUsedCount", "vmPurgeableCount"];

export interface SystemSample {
  at: number;
  performance: SysmonSampleDelta | null;
  /** 全机 CPU 占用百分比（用户 + 系统）。 */
  cpuPercent: number | null;
  /**
   * 系统内存各项，按字段名存原始值。
   *
   * **单位不统一**：`physMemSize` 是字节，`vm*Count` 是页数。
   * 要给人看就用 `memoryBreakdown` 换算，别直接当字节用。
   */
  memory: Map<string, number>;
  processAt?: number;
  processes: ProcessSample[];
}

/** iOS 的页大小。arm64 现在是 16K，老设备 4K——采样里只有页数，得反推是哪个。 */
const PAGE_SIZES = [16384, 4096];

export interface MemoryBreakdown {
  /** 物理内存总量，字节。 */
  total: number;
  /** 已用，字节。 */
  used: number;
  /** 可清除（系统吃紧时能直接回收的缓存），字节。取不到时为 null。 */
  purgeable: number | null;
  /** 算这一份时用的页大小，界面上注明，免得数字对不上时查不出原因。 */
  pageSize: number;
}

/**
 * 页数换成字节。
 *
 * 采样里给的是页数，而页大小没一起给。拿「空闲 + 已用应该铺满物理内存」当标尺，
 * 两个候选里挑误差小的那个；误差超过三成就认输，返回 null（宁可不显示，也不显示错的）。
 */
export function inferPageSize(physMemSize: number, countedPages: number): number | null {
  if (!(physMemSize > 0) || !(countedPages > 0)) return null;
  let best: { size: number; error: number } | null = null;
  for (const size of PAGE_SIZES) {
    const error = Math.abs(countedPages * size - physMemSize) / physMemSize;
    if (!best || error < best.error) best = { size, error };
  }
  return best && best.error <= 0.3 ? best.size : null;
}

/** 把一次采样里的内存字段整理成能直接显示的字节数。算不出来返回 null。 */
export function memoryBreakdown(sample: SystemSample): MemoryBreakdown | null {
  const total = sample.memory.get("physMemSize") ?? null;
  const free = sample.memory.get("vmFreeCount") ?? null;
  const used = sample.memory.get("vmUsedCount") ?? null;
  if (total === null || free === null || used === null) return null;
  const pageSize = inferPageSize(total, free + used);
  if (pageSize === null) return null;
  const purgeable = sample.memory.get("vmPurgeableCount");
  return {
    total,
    used: used * pageSize,
    purgeable: purgeable === undefined ? null : purgeable * pageSize,
    pageSize,
  };
}

/** 一条 DTX 消息里可能混着好几种行，按 key 认。 */
function pickRows(payload: unknown): Record<string, PlistValue>[] {
  const rows: Record<string, PlistValue>[] = [];
  const visit = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (isPlistDict(value)) {
      if (value.DTTapMessagePlist !== undefined) visit(value.DTTapMessagePlist);
      else rows.push(value);
    }
  };
  visit(payload);
  return rows;
}

/**
 * 把一次采样解析成好用的形状。
 * 回包形状按系统版本有差别，所以每一项都「有就取、没有就留 null」，不假设字段一定在。
 */
export function parseSample(
  payload: unknown,
  procAttrs: string[],
  sysAttrs: string[],
  directory: Map<number, ProcessInfo>,
  at: number,
): SystemSample | null {
  const rows = pickRows(payload);
  const processRow = rows.find((row) => row.Processes !== undefined);
  const cpuRow = rows.find((row) => row.SystemCPUUsage !== undefined);
  const systemRow = rows.find((row) => row.System !== undefined);
  if (!processRow && !cpuRow && !systemRow) return null;

  const processes: ProcessSample[] = [];
  const table = processRow && isPlistDict(processRow.Processes) ? processRow.Processes : null;
  if (table) {
    const pidIndex = procAttrs.indexOf("pid");
    const cpuIndex = procAttrs.indexOf("cpuUsage");
    const footprintIndex = procAttrs.indexOf("physFootprint");
    const residentIndex = procAttrs.indexOf("memResidentSize");
    for (const [key, value] of Object.entries(table)) {
      // 每个进程是一个数组，顺序就是 procAttrs 的顺序
      if (!Array.isArray(value)) continue;
      const pid = pidIndex >= 0 ? (asNumber(value[pidIndex]) ?? Number(key)) : Number(key);
      if (!Number.isFinite(pid)) continue;
      const info = directory.get(pid);
      const cpu = asNumber(value[cpuIndex]);
      const footprint = asNumber(value[footprintIndex]);
      const resident = footprint === null || footprint < 0;
      const bytes = resident ? asNumber(value[residentIndex]) : footprint;
      processes.push({
        pid,
        name: info?.name || `pid ${pid}`,
        appName: info?.appName,
        bundleId: info?.bundleId,
        startedAt: info?.startedAt,
        isApplication: info?.isApplication ?? false,
        cpuPercent: cpu === null ? null : Math.round(cpu * 10) / 10,
        memoryBytes: bytes !== null && bytes >= 0 ? bytes : null,
        resident: resident && bytes !== null && bytes >= 0,
      });
    }
  }

  const memory = new Map<string, number>();
  const systemValues = systemRow?.System;
  if (Array.isArray(systemValues)) {
    // System 是按 sysAttrs 顺序排的数组，名字得靠协商时拿到的那份对上
    systemValues.forEach((value, index) => {
      const name = sysAttrs[index];
      const amount = asNumber(value);
      if (name && amount !== null) memory.set(name, amount);
    });
  }

  const performance = api.parseSysmonSample(payload, sysAttrs, at);
  return {
    at, performance,
    cpuPercent: performance?.cpuPercent ?? null,
    memory,
    processAt: table ? at : undefined,
    processes: processes.sort((a, b) => (b.cpuPercent ?? -1) - (a.cpuPercent ?? -1)),
  };
}

/** 问设备支持哪些字段，再和想要的取交集。问不到就用想要的那一份。 */
async function negotiateAttrs(dtx: DtxConnection, channel: number, selector: string, wanted: string[]): Promise<string[]> {
  try {
    const id = await dtx.callMethod(channel, selector, [], true);
    const reply = await dtx.waitForReply(id);
    const supported = Array.isArray(reply.payload) ? reply.payload.filter((item): item is string => typeof item === "string") : [];
    if (supported.length === 0) return wanted;
    const picked = wanted.filter((name) => supported.includes(name));
    debugMessage("dvt", "{0}：设备支持 {1} 个，用上 {2} 个", selector, supported.length, picked.length);
    return picked.length > 0 ? picked : wanted;
  } catch (error) {
    debugMessage("dvt", "{0} 问不到，用默认字段 {1}", selector, describeError(error));
    return wanted;
  }
}

async function readProcessDirectory(dtx: DtxConnection, channel: number, signal: AbortSignal, timeout?: number) {
  try {
    const id = await dtx.callMethod(channel, "runningProcesses", [], true);
    const reply = await dtx.waitForReply(id, timeout, signal);
    if (!Array.isArray(reply.payload)) return null;
    const directory = new Map<number, ProcessInfo>();
    for (const item of reply.payload) {
      if (!isPlistDict(item)) continue;
      const pid = asNumber(item.pid);
      if (pid !== null) directory.set(pid, processInfo(item));
    }
    return directory;
  } catch (error) {
    if (!signal.aborted) debugMessage("dvt", "取进程名失败 {0}", describeError(error));
    return null;
  }
}

interface SysmonOptions {
  intervalMs?: number;
  /** 收到一次采样调一次。字段名已经对进 sample.memory，调用方不用再管顺序。 */
  onSample: (sample: SystemSample) => void;
  signal: AbortSignal;
}

export async function monitorSystem(session: DeviceSession, options: SysmonOptions): Promise<void> {
  const intervalMs = options.intervalMs ?? 1000;
  const { signal } = options;
  if (signal.aborted) return;
  // The SDK keeps the open signal for the entire stream. Detach it after
  // startup so cancelling the sample wait still lets us send "stop".
  const opening = new AbortController();
  const cancelOpening = () => opening.abort();
  signal.addEventListener("abort", cancelOpening);
  let dtx: DtxConnection | undefined;
  try {
    dtx = await api.DtxConnection.open(session, { signal: opening.signal });
    if (signal.aborted) return;
    const infoChannel = await dtx.makeChannel(api.DVT_CHANNELS.deviceInfo);
    const procAttrs = await negotiateAttrs(dtx, infoChannel, "sysmonProcessAttributes", WANTED_PROC_ATTRS);
    const sysAttrs = await negotiateAttrs(dtx, infoChannel, "sysmonSystemAttributes", WANTED_SYS_ATTRS);
    let directory = await readProcessDirectory(dtx, infoChannel, signal) ?? new Map<number, ProcessInfo>();
    if (signal.aborted) return;
    let refreshAfter = Date.now() + 15_000;

    const channel = await dtx.makeChannel(api.DVT_CHANNELS.sysmonTap);
    const config = {
      ur: intervalMs,
      bm: 0,
      procAttrs,
      sysAttrs,
      cpuUsage: true,
      physFootprint: true,
      sampleInterval: intervalMs * 1_000_000,
    };
    await dtx.callMethod(channel, "setConfig:", [api.archivedArg(config)], false);
    await dtx.callMethod(channel, "start", [], false);
    signal.removeEventListener("abort", cancelOpening);
    debugMessage("dvt", "sysmontap 已开始，间隔 {0} ms", intervalMs);

    try {
      while (!signal.aborted) {
        const message = await dtx.nextChannelMessage(channel, { timeoutMs: 15000, signal });
        if (message.conversationIndex !== 0 || signal.aborted) continue;
        if (message.payload === undefined) continue;
        const sample = parseSample(message.payload, procAttrs, sysAttrs, directory, Date.now());
        if (!sample) continue;
        options.onSample(sample);
        // Resolve newly launched apps on the same DTX connection, outside the sample read.
        if (!signal.aborted && sample.at >= refreshAfter && sample.processes.some(p => p.pid > 0 && !directory.has(p.pid))) {
          refreshAfter = sample.at + 15_000;
          const updated = await readProcessDirectory(dtx, infoChannel, signal, 1500);
          if (updated?.size) directory = updated;
        }
      }
    } finally {
      // 不停的话设备会一直往回推，白耗电
      await dtx.callMethod(channel, "stop", [], false).catch(() => undefined);
      debugMessage("dvt", "sysmontap 已停止");
    }
  } finally {
    signal.removeEventListener("abort", cancelOpening);
    await dtx?.close().catch(() => undefined);
  }
}
