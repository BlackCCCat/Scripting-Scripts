import { Script } from "scripting";
import { DEFAULT_SERVICE_NAME, SHIM_SERVICE_NAME } from "../../constants";
import { performRsdCheckinOnStream, recvFramedPlistDict, sendFramedPlist } from "../../core/rsd_plist";
import type { ByteStream } from "../../core/stream";
import type { ProviderStatus } from "./engine";
import type { ConnectionCheckResult } from "../../types";
import { getStrings, loadActiveLanguage } from "../../utils/i18n";
import {
  attachLoopbackTunnel, loopbackStatus, openLoopback,
  type LoopbackTunnel,
} from "./client/loopback";

const LOCKDOWN = "com.apple.mobile.lockdown.remote.trusted";
const strings = () => getStrings(loadActiveLanguage()).loopback;
export class LoopbackSetupError extends Error {}

function setupError(error: unknown): LoopbackSetupError {
  if (error instanceof LoopbackSetupError) return error;
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: string } | null)?.code;
  if (code === "SCRIPT_SESSION_SCRIPT_NOT_FOUND" || message.includes("SCRIPT_SESSION_SCRIPT_NOT_FOUND")) {
    return new LoopbackSetupError(strings().missing);
  }
  if (code === "SCRIPT_INVOCATION_BLOCKED") return new LoopbackSetupError(strings().blocked);
  return new LoopbackSetupError(`Loopback · ${message}`);
}

function checkStatus(state: ProviderStatus): ProviderStatus {
  if (!state || state.status === "unsupported" || state.status === "error") {
    throw new LoopbackSetupError(state?.message || strings().unavailable);
  }
  return state;
}

// 页面刷新只查询状态。配对和建连必须由用户主动触发。
export async function readLoopbackStatus() {
  try {
    return checkStatus(await loopbackStatus(15_000));
  } catch (error) {
    throw setupError(error);
  }
}

export async function acquireTunnel(cancelled = () => false) {
  const checkCancelled = () => {
    if (cancelled()) throw new LoopbackSetupError(strings().cancelled);
  };
  try {
    checkCancelled();
    await readLoopbackStatus();
    checkCancelled();
    const state = checkStatus(await openLoopback(180_000));
    checkCancelled();
    if (state.status !== "tunnel_open" || state.ready !== true) {
      throw new LoopbackSetupError(state.message || (state.status === "not_paired"
        ? strings().notPaired : strings().unavailable));
    }
    const backend = state.backend ?? "native";
    if (backend === "native") {
      const granted = await Script.requestAccess({
        localDevVPN: strings().vpnReason,
      });
      checkCancelled();
      if (!granted.includes("localDevVPN")) throw new LoopbackSetupError(strings().denied);
    }
    const tunnel = await attachLoopbackTunnel(state);
    if (!tunnel) throw new LoopbackSetupError(strings().attachFailed);
    if (cancelled()) {
      await tunnel.close().catch(() => undefined);
      throw new LoopbackSetupError(strings().cancelled);
    }
    return { tunnel, backend, engine: state.engine, sessionId: state.sessionId };
  } catch (error) {
    throw setupError(error);
  }
}

type Handle = Awaited<ReturnType<typeof acquireTunnel>>;
type Service = { name: string; port: number };

function chooseService(services: Service[], preferred: string) {
  for (const name of [preferred.trim(), SHIM_SERVICE_NAME, DEFAULT_SERVICE_NAME]) {
    const match = services.find(service => service.name === name);
    if (match) return match;
  }
}

async function lockdownRequest(tunnel: LoopbackTunnel, request: Record<string, string>) {
  const stream = await tunnel.connect({ serviceName: LOCKDOWN, timeout: 10_000 });
  try {
    const reader = await performRsdCheckinOnStream(stream);
    await sendFramedPlist(stream, { Label: "Reloc", ...request });
    return await recvFramedPlistDict(reader);
  } finally {
    await stream.close().catch(() => undefined);
  }
}

async function resolveCarKit(handle: Handle, services: Service[], preferred: string): Promise<Service> {
  const direct = chooseService(services, preferred);
  if (direct) return direct;
  // Python 通道只能按已公布的服务打开。仅原生句柄可连接 StartService 返回的临时端口。
  if (handle.backend === "python") throw new LoopbackSetupError(strings().channelCarKit);
  if (!services.some(s => s.name === LOCKDOWN)) throw new LoopbackSetupError(strings().noCarKit);
  // Lockdown 接受设备上的服务名，.shim.remote 只是 RSD 目录别名。
  const name = DEFAULT_SERVICE_NAME;
  const reply = await lockdownRequest(handle.tunnel, { Request: "StartService", Service: name });
  const port = Number(reply.Port);
  if (reply.Error || reply.EnableServiceSSL || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new LoopbackSetupError(`${strings().noCarKit} (${String(reply.Error ?? (reply.EnableServiceSSL ? "EnableServiceSSL" : "StartService"))})`);
  }
  return { name, port };
}

export async function openCarKitServiceStream(handle: Handle, preferred: string) {
  const services = await handle.tunnel.listServices({ timeout: 15_000 });
  const service = await resolveCarKit(handle, services, preferred);
  const target = handle.backend === "python" ? { serviceName: service.name } : { port: service.port };
  // Python 后端建立服务通道本身最多等待 18 秒。
  const stream: ByteStream = await handle.tunnel.connect({ ...target, timeout: handle.backend === "python" ? 25_000 : 10_000 });
  try {
    if (service.name.endsWith(".shim.remote")) await performRsdCheckinOnStream(stream);
    return { stream, serviceName: service.name, servicePort: service.port, services };
  } catch (error) {
    await stream.close().catch(() => undefined);
    throw error;
  }
}

export async function verifyDeviceConnection(preferred: string, cancelled = () => false): Promise<ConnectionCheckResult> {
  const handle = await acquireTunnel(cancelled);
  try {
    const { stream, serviceName, services } = await openCarKitServiceStream(handle, preferred);
    await stream.close().catch(() => undefined);
    let udid = "";
    if (!cancelled() && services.some(service => service.name === LOCKDOWN)) {
      try {
        const reply = await lockdownRequest(handle.tunnel, { Request: "GetValue", Key: "UniqueDeviceID" });
        if (typeof reply.Value === "string") udid = reply.Value;
      } catch {
        // 读取设备标识仅用于诊断，不影响已验证的 CarKit 连接。
      }
    }
    return { backend: handle.backend, engine: handle.engine, sessionId: handle.sessionId, udid, carkitService: serviceName, servicesCount: services.length };
  } finally {
    await handle.tunnel.close().catch(() => undefined);
  }
}
