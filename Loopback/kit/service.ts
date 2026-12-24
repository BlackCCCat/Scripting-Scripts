import { Script } from "scripting";
import { loadPairing } from "../core/pairing";
import { tx } from "../core/i18n";
import { describeError } from "../core/debug";
import { deviceHub } from "./hub";
import { developerImage } from "./developerImage";
import { DdiError } from "./ddi";
import type { PageCoordinator } from "./presentation";
import { missingBackend } from "./backend";
import { directTunnelMissing } from "./direct/session";
import { VpnUnsupportedError } from "./apiSupport";
import { unsupportedReply } from "./serviceResult";

const LOCATION = "com.apple.instruments.dtservicehub";

function status() {
  const active = deviceHub.current;
  if (!active) return {
    status: loadPairing() ? "paired" : "not_paired", ready: false, backend: deviceHub.backend === "native" ? "native" : "python", engine: deviceHub.backend,
  };
  return {
    status: "tunnel_open", ready: true, backend: active.backend, engine: deviceHub.transport, sessionId: active.id,
    serviceCount: active.services.size, locationAvailable: active.services.has(LOCATION),
    ...(active.backend === "python" ? { plistChannel: true, serverAddress: active.info.serverAddress, rsdPort: active.info.serverRSDPort } : {}),
  };
}

export async function serveLoopback(message: ScriptSession.Value, request: ScriptSession.ServiceRequest, pages: PageCoordinator): Promise<ScriptSession.Value> {
  if (!message || typeof message !== "object" || Array.isArray(message)) throw new Error("Expected a command object");
  const { command, sessionId } = message;
  if (command === "ensureDeveloperImage" && (deviceHub.isDirect || deviceHub.backend !== "native" || missingBackend().length)) {
    await developerImage.refresh();
    return { ...unsupportedReply(command, ["Native RSD"]), cache: developerImage.state,
      message: tx("挂载开发者镜像需要切换到原生 RSD。", "Switch to native RSD to install the developer image.") };
  }
  if (command === "developerImageStatus") {
    await developerImage.refresh();
    return { status: "ok", cache: developerImage.state };
  }
  if (command === "downloadDeveloperImage") {
    await developerImage.refresh();
    const state = developerImage.state;
    if (state.ready) return { status: "already_ready", cache: state };
    if (state.busy) return { status: "busy", cache: state };
    // 启动后台下载后立即返回；进度由 developerImageStatus 查询。
    void developerImage.download();
    return { status: "started", cache: developerImage.state };
  }
  if (command === "ensureDeveloperImage") {
    await developerImage.refresh();
    if (!loadPairing()) return { status: "not_paired", ready: false, cache: developerImage.state };
    if (developerImage.state.install.busy) return { status: "busy", ready: false, cache: developerImage.state };
    try {
      const session = await deviceHub.getNative();
      const result = await developerImage.ensure(session);
      return { status: result.kind, ready: true, version: result.version, cache: developerImage.state };
    } catch (error) {
      if (error instanceof DdiError) {
        const unsupported = error.stage === "check" && /26\.4|另一套/.test(error.message);
        return {
          status: unsupported ? "unsupported" : "error",
          ready: false,
          stage: error.stage,
          message: error.message,
          cache: developerImage.state,
        };
      }
      return {
        status: "error",
        ready: false,
        message: error instanceof Error ? error.message : describeError(error),
        cache: developerImage.state,
      };
    }
  }
  if (command === "releaseTunnel") {
    if (sessionId !== undefined && (typeof sessionId !== "string" || !sessionId)) throw new Error("Invalid session ID");
    const released = await deviceHub.disconnect(sessionId);
    return released ? { status: "tunnel_closed", released: true } : { ...status(), released: false };
  }
  if (command !== "status" && command !== "ensureTunnel" && command !== "openServiceChannel" &&
      command !== "openLocationChannel" && command !== "listServices" && command !== "verifyBattery") {
    throw new Error("Unknown command");
  }
  if (command === "openServiceChannel") {
    const hasName = typeof message.serviceName === "string" && message.serviceName.length > 0;
    const hasPort = typeof message.port === "number" && Number.isInteger(message.port) && message.port > 0 && message.port <= 65535;
    if (hasName === hasPort || (hasName && message.port !== undefined) || (hasPort && message.serviceName !== undefined)) {
      return { status: "error", ready: false, message: "Specify one RSD service name or port" };
    }
  }
  const route = deviceHub.current || command === "status" ? null : deviceHub.currentRoute();
  const missing =
    deviceHub.current || route?.kind === "error"
      ? []
      : route?.kind === "direct"
        ? directTunnelMissing()
        : missingBackend(deviceHub.backend);
  if (missing.length) return unsupportedReply(command, missing);
  if (command === "openLocationChannel" && request.caller.name.trim() !== "WLOC") {
    return { status: "error", message: "This compatibility command is reserved for WLOC" };
  }
  try {
    await deviceHub.refresh();
    if (sessionId !== undefined && (!sessionId || sessionId !== deviceHub.current?.id)) {
      return { status: "error", ready: false, message: tx("隧道会话已结束", "Tunnel session expired") };
    }
    if (command === "status") return status();
    if (!deviceHub.connected) {
      const pendingRoute = route ?? deviceHub.currentRoute();
      if (pendingRoute.kind === "error") {
        return { status: "error", ready: false, message: pendingRoute.message };
      }
      if (pendingRoute.kind === "rp" && !loadPairing()) {
        if (command !== "ensureTunnel" || !await pages.waitForPairing()) {
          return { status: "not_paired", ready: false, message: tx("请先在回环中完成配对。", "Complete pairing in Loopback first.") };
        }
      }
    }
    const previous = deviceHub.current;
    const session = sessionId ? previous : await deviceHub.get();
    if (!session || (sessionId && session.id !== sessionId)) throw new Error("Tunnel session expired");
    if (command === "ensureTunnel") {
      if (message.minimizeAfterConnect === true && pages.visible && Script.supportsMinimization()) {
        await Script.minimize().catch(() => false);
      }
      return { ...status(), opened: previous !== session };
    }
    if (command === "listServices") {
      if (message.refresh === true) await session.refreshServices();
      if (deviceHub.current !== session) throw new Error("Tunnel session expired");
      return { ...status(), services: Object.fromEntries(session.services) };
    }
    if (command === "verifyBattery") {
      if (session.backend !== "python") return { status: "unsupported", ready: false };
      return { ...status(), result: await session.battery() };
    }
    const name = command === "openLocationChannel" ? LOCATION : message.serviceName ??
      [...session.services].find(([, port]) => port === message.port)?.[0];
    if (typeof name !== "string" || !session.services.has(name)) throw new Error("Unknown RSD service");
    if (session.backend === "native") {
      return { ...status(), status: "native_channel", serviceName: name, port: session.services.get(name)! };
    }
    const plistAuth = command === "openServiceChannel" && message.auth === "plist";
    const channel = await session.openChannel(name, plistAuth);
    return { status: command === "openLocationChannel" ? "location_channel" : "service_channel",
      backend: session.backend, engine: deviceHub.transport, sessionId: session.id, ...(plistAuth ? { auth: "plist" } : {}), ...channel };
  } catch (error) {
    if (error instanceof VpnUnsupportedError) return unsupportedReply(command, error.missing);
    return { status: "error", ready: false, message: error instanceof Error ? error.message : describeError(error) };
  }
}
