import { acquireTunnel, LoopbackSetupError, openCarKitServiceStream } from "../services/rsd/loopback";
import { VirtualTransport } from "../services/virtual/transport";
import type { LoopbackTunnel } from "../services/rsd/client/loopback";
import type {
  LoopbackEngine,
  ProtocolEvent,
  SessionConfiguration,
  SessionSnapshot,
  TargetLocation,
} from "../types";
import { readU32BE } from "./bytes";
import { debugLog } from "./debug";
import { IAP2Link, IAP2LinkError } from "./iap2_link";
import { IAP2Message, IAP2Parameter } from "./iap2_wire";
import type { MFiSigner } from "./mfi_signer";
import { CoordinateTransform, NMEAGenerator } from "./nmea";
import { delay, type ByteStream } from "./stream";

export class LiveLocationBox {
  private current: TargetLocation;

  constructor(initial: TargetLocation) {
    this.current = { ...initial };
  }

  get(): TargetLocation {
    return this.current;
  }

  set(location: TargetLocation): void {
    this.current = { ...location };
  }
}

export function isCellularGuideCandidate(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code ?? "";
  if (code === "ECONNREFUSED" || code === "ENETUNREACH" || code === "EHOSTUNREACH") return true;
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes("只绑在回环地址上") ||
    message.includes("没有开放端口") ||
    message.includes("连接被拒绝") ||
    message.includes("拒绝了连接") ||
    message.includes("路由不存在") ||
    message.includes("握手超时")
  );
}

interface SessionOptions {
  configuration: SessionConfiguration;
  mfiSigner: MFiSigner;
  onProgress?: (text: string) => void;
  onConnected?: (backend: "native" | "python" | "virtual", service: string, sessionId?: string, engine?: LoopbackEngine) => void;
}

type SocketRunOutcome =
  | { kind: "completed"; packetCount: number }
  | { kind: "reconnectRequested"; reason: string; packetCount: number }
  | { kind: "recoverableError"; error: string; didSendPackets: boolean; packetCount: number }
  | { kind: "fatalError"; error: string };

export class AccessoryLocationSession {
  readonly locationBox: LiveLocationBox;
  private cancelled = false;
  private coreLocationConfirmed = false;
  private fastBurstUntil = 0;
  private pendingKalmanReset = false;
  private burstMotionPacketsRemaining = 0;
  private pendingReconnectReason: string | null = null;
  private fallbackRealLocation: TargetLocation | null = null;
  private activeLink: IAP2Link | null = null;
  private activeVirtual: VirtualTransport | null = null;
  private activeTunnel: LoopbackTunnel | null = null;
  private activeRunPromise: Promise<void> | null = null;

  constructor(
    initialLocation: TargetLocation,
    private readonly onEvent: (event: ProtocolEvent) => void,
    private readonly onSnapshot: (snapshot: SessionSnapshot) => void,
    private readonly onSubscriptionRestarted?: () => void,
    private readonly onUnrecoverableGuide?: (error: unknown) => void,
    private readonly onAuthenticated?: () => void,
    private readonly onLocationRequested?: () => void,
    private readonly onLocationStopped?: () => void,
  ) {
    this.locationBox = new LiveLocationBox(initialLocation);
  }

  /**
   * 标记系统是否已确认切至外设位置（同步上游 v1.0.3 markCoreLocationConfirmed），锁稳后提前结束 5Hz 高频突发节省功耗。
   */
  markCoreLocationConfirmed(confirmed: boolean): void {
    this.coreLocationConfirmed = confirmed;
  }

  /**
   * 触发临时高频注入突发（5 Hz / 200ms），帮助 locationd 在刚订阅或切换点位时迅速锁定外设 GPS（对齐上游 triggerFastBurst）。
   */
  triggerFastBurst(seconds = 15.0): void {
    const until = Date.now() + Math.max(0, seconds) * 1000;
    this.fastBurstUntil = Math.max(this.fastBurstUntil, until);
  }

  /**
   * 运行中更新目标坐标时触发 Kalman 复位脉冲（先发 void 清除旧点惯性 + 短暂 0.4kn 微速 + 5 Hz 突发），对齐上游 notifyLocationUpdated。
   */
  notifyLocationUpdated(resetKalman = true, burstSeconds = 10.0): void {
    this.coreLocationConfirmed = false;
    if (resetKalman) {
      this.pendingKalmanReset = true;
      this.burstMotionPacketsRemaining = Math.max(this.burstMotionPacketsRemaining, 2);
    }
    this.triggerFastBurst(burstSeconds);
  }

  /**
   * 记录停止前最近一次确认的本机真实位置，停止时用于下发高误差 (HDOP=35.0) 劣化报文促使室内 Wi-Fi 立刻接管（同步上游 v1.0.2）。
   */
  setFallbackRealLocation(location: TargetLocation | null): void {
    this.fallbackRealLocation = location ? { ...location } : null;
  }

  /**
   * 若 0xAA05 后迟迟未等到 0xFFFA，请求主动重置并快速重建一次 iAP2 链路清理卡住的 iap2d 状态（对齐上游 requestLinkReconnect）。
   */
  requestLinkReconnect(reason: string): void {
    this.pendingReconnectReason = reason;
  }

  start(options: SessionOptions): void {
    this.cancelled = false;
    this.coreLocationConfirmed = false;
    this.fastBurstUntil = 0;
    this.pendingKalmanReset = false;
    this.burstMotionPacketsRemaining = 0;
    this.pendingReconnectReason = null;
    this.activeRunPromise = this.runLoop(options).finally(() => {
      this.activeRunPromise = null;
    });
  }

  async stop(): Promise<void> {
    this.cancelled = true;
    if (this.activeLink && this.activeRunPromise) {
      await Promise.race([this.activeRunPromise, delay(this.activeVirtual ? 3200 : 900)]);
    }
    await this.activeLink?.close().catch(() => undefined);
    await this.activeVirtual?.close().catch(() => undefined);
    await this.activeTunnel?.close().catch(() => undefined);
  }

  private emitEvent(name: string, details: Record<string, unknown> = {}, isError = false): void {
    const payload = { ...details, event: name };
    let detail = "";
    try {
      detail = JSON.stringify(payload);
    } catch {
      detail = JSON.stringify({ event: name });
    }
    debugLog(isError ? "err" : "proto", `${name} ${detail}`);
    this.onEvent({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: new Date().toISOString(),
      name,
      detail,
      isError,
    });
  }

  private async sleepCancellable(ms: number, deadlineMs: number | null): Promise<void> {
    const targetEnd = Date.now() + ms;
    while (!this.cancelled) {
      const now = Date.now();
      if (now >= targetEnd) return;
      if (deadlineMs !== null && now >= deadlineMs) return;
      await delay(Math.min(150, targetEnd - now));
    }
  }

  private async runLoop(options: SessionOptions): Promise<void> {
    const { configuration, mfiSigner } = options;
    let overallDeadline: number | null = null;

    let snapshot: SessionSnapshot = {
      isRunning: true,
      mode: configuration.mode,
      lockdownConnected: false,
      linkReady: false,
      identified: false,
      authenticated: false,
      activeSentences: [],
      packetsAcknowledged: 0,
      lastError: null,
    };
    this.onSnapshot({ ...snapshot });

    const virtual = configuration.connectionMethod === "virtual";
    let reconnectAttempt = 0;
    let cumulativePackets = 0;

    while (!this.cancelled) {
      if (overallDeadline !== null && Date.now() >= overallDeadline) break;

      this.emitEvent(virtual ? "virtual_connecting" : "loopback_connecting", { attempt: reconnectAttempt + 1 });
      let tunnel: LoopbackTunnel | null = null;
      let local: VirtualTransport | null = null;

      try {
        let stream: ByteStream;
        if (virtual) {
          local = new VirtualTransport(() => this.cancelled, text => {
            this.emitEvent("virtual_setup", { text });
            options.onProgress?.(text);
          });
          this.activeVirtual = local;
          await local.open();
          stream = local;
          this.emitEvent("virtual_endpoint_connected");
        } else {
          const handle = await acquireTunnel(() => this.cancelled);
          tunnel = handle.tunnel;
          this.activeTunnel = tunnel;
          const service = await openCarKitServiceStream(handle, configuration.serviceName);
          stream = service.stream;
          if (!this.cancelled) {
            options.onConnected?.(handle.backend, service.serviceName, handle.sessionId, handle.engine);
            this.emitEvent("loopback_service_connected", {
              backend: handle.backend,
              engine: handle.engine,
              service: service.serviceName,
              service_port: service.servicePort,
              services: service.services.length,
            });
          }
        }
        if (this.cancelled) {
          await stream.close().catch(() => undefined);
          await tunnel?.close().catch(() => undefined);
          this.activeVirtual = null;
          this.activeTunnel = null;
          break;
        }
        // 首次安装依赖或配对的等待时间不计入定位时长，重连时沿用原截止时间。
        if (overallDeadline === null && configuration.durationSeconds > 0) {
          overallDeadline = Date.now() + configuration.durationSeconds * 1000;
        }

        const attemptSnapshot: SessionSnapshot = {
          isRunning: true,
          mode: configuration.mode,
          lockdownConnected: true,
          linkReady: false,
          identified: false,
          authenticated: false,
          activeSentences: [],
          packetsAcknowledged: cumulativePackets,
          lastError: null,
        };
        this.onSnapshot({ ...attemptSnapshot });

        const outcome = await this.runOnStream({
          stream,
          onReady: virtual ? () => options.onConnected?.("virtual", "iAP2") : undefined,
          configuration,
          mfiSigner,
          initialSnapshot: attemptSnapshot,
          overallDeadline,
          keepRunningOnExit: configuration.mode === "send",
        });

        await local?.close();
        this.activeVirtual = null;
        await tunnel?.close().catch(() => undefined);
        this.activeTunnel = null;

        if (outcome.kind === "completed") {
          cumulativePackets = outcome.packetCount;
          snapshot = {
            ...attemptSnapshot,
            packetsAcknowledged: cumulativePackets,
            isRunning: false,
          };
          this.onSnapshot(snapshot);
          return;
        }

        if (outcome.kind === "fatalError") {
          snapshot = {
            ...attemptSnapshot,
            lastError: outcome.error,
            isRunning: false,
          };
          this.onSnapshot(snapshot);
          return;
        }

        cumulativePackets = outcome.packetCount;
        if (configuration.mode !== "send" || this.cancelled) {
          snapshot.lastError = this.cancelled ? null : outcome.kind === "recoverableError" ? outcome.error : null;
          break;
        }
        if (overallDeadline !== null && Date.now() >= overallDeadline) break;

        if (outcome.kind === "reconnectRequested") {
          reconnectAttempt = 0;
          snapshot = {
            isRunning: true,
            mode: configuration.mode,
            lockdownConnected: false,
            linkReady: false,
            identified: false,
            authenticated: false,
            activeSentences: [],
            packetsAcknowledged: cumulativePackets,
            lastError: null,
          };
          this.onSnapshot({ ...snapshot });
          this.emitEvent("reconnecting", { attempt: 1, delay_s: 0.35, reason: outcome.reason });
          await this.sleepCancellable(350, overallDeadline);
          continue;
        }

        if (virtual && !cumulativePackets && reconnectAttempt >= 2) {
          snapshot.lastError = outcome.error;
          this.emitEvent("error", { detail: outcome.error }, true);
          break;
        }
        if (outcome.didSendPackets) reconnectAttempt = 0;
        reconnectAttempt += 1;
        const delaySec = Math.min(5.0, Math.pow(1.5, reconnectAttempt - 1));
        snapshot = {
          isRunning: true,
          mode: configuration.mode,
          lockdownConnected: false,
          linkReady: false,
          identified: false,
          authenticated: false,
          activeSentences: [],
          packetsAcknowledged: cumulativePackets,
          lastError: `连接断开，${delaySec.toFixed(1)} 秒后自动重连（第 ${reconnectAttempt} 次）`,
        };
        this.onSnapshot({ ...snapshot });
        this.emitEvent("reconnecting", { attempt: reconnectAttempt, delay_s: delaySec, reason: outcome.error }, true);
        await this.sleepCancellable(delaySec * 1000, overallDeadline);
      } catch (error) {
        await local?.close().catch(() => undefined);
        this.activeVirtual = null;
        await tunnel?.close().catch(() => undefined);
        this.activeTunnel = null;

        if (this.cancelled) break;
        const errText = error instanceof Error ? error.message : String(error);

        if (!virtual && reconnectAttempt === 0 && isCellularGuideCandidate(error)) {
          this.onUnrecoverableGuide?.(error);
        }

        if (
          configuration.mode !== "send" ||
          virtual || error instanceof LoopbackSetupError ||
          (cumulativePackets === 0 && reconnectAttempt >= 2)
        ) {
          snapshot.lastError = errText;
          this.emitEvent("error", { detail: errText }, true);
          break;
        }

        if (cumulativePackets > 0 && isCellularGuideCandidate(error) && reconnectAttempt >= 6) {
          const stoppedNotice = `定位已注入（ACK ${cumulativePackets}），蜂窝切网后通道暂不可达；若需继续改点请再开关一次飞行模式`;
          snapshot.lastError = stoppedNotice;
          this.emitEvent("error", { detail: stoppedNotice }, true);
          break;
        }

        reconnectAttempt += 1;
        const delaySec = isCellularGuideCandidate(error)
          ? 1.5
          : Math.min(5.0, Math.pow(1.5, reconnectAttempt - 1));
        snapshot = {
          isRunning: true,
          mode: configuration.mode,
          lockdownConnected: false,
          linkReady: false,
          identified: false,
          authenticated: false,
          activeSentences: [],
          packetsAcknowledged: cumulativePackets,
          lastError: `通道中断，${delaySec.toFixed(1)} 秒后自动重连（第 ${reconnectAttempt} 次）`,
        };
        this.onSnapshot({ ...snapshot });
        this.emitEvent("reconnecting", { attempt: reconnectAttempt, delay_s: delaySec, reason: errText }, true);
        await this.sleepCancellable(delaySec * 1000, overallDeadline);
      }
    }

    this.onSnapshot({
      ...snapshot,
      packetsAcknowledged: cumulativePackets,
      isRunning: false,
    });
  }

  private async runOnStream(options: {
    stream: ByteStream;
    onReady?: () => void;
    configuration: SessionConfiguration;
    mfiSigner: MFiSigner;
    initialSnapshot: SessionSnapshot;
    overallDeadline: number | null;
    keepRunningOnExit: boolean;
  }): Promise<SocketRunOutcome> {
    const { stream, configuration, mfiSigner, initialSnapshot, overallDeadline, keepRunningOnExit } = options;
    const snapshot: SessionSnapshot = { ...initialSnapshot, isRunning: true, mode: configuration.mode };
    const initialPacketCount = snapshot.packetsAcknowledged;
    this.onSnapshot({ ...snapshot });

    const virtual = configuration.connectionMethod === "virtual";
    const link = new IAP2Link(stream, (event, details) => this.emitEvent(event, details));
    this.activeLink = link;
    let resetSent = false;

    try {
      await link.handshake();
      if (!this.cancelled) options.onReady?.();
      snapshot.linkReady = true;
      this.onSnapshot({ ...snapshot });

      const startTime = Date.now();
      const authDeadline = startTime + 12_000;
      const deadline = overallDeadline ?? (
        configuration.durationSeconds > 0
          ? startTime + configuration.durationSeconds * 1000
          : null
      );

      let activeSentences = new Set<number>();
      const lastSent = new Map<number, number>();
      const minIntervalsMs = new Map<number, number>();
      let sawLocationStopped = false;

      while (!this.cancelled) {
        if (this.pendingReconnectReason) {
          const reason = this.pendingReconnectReason;
          this.pendingReconnectReason = null;
          if (snapshot.authenticated) {
            if (activeSentences.size > 0) {
              const voidMap = NMEAGenerator.voidLocationSentences();
              const voidOutgoing = [...activeSentences]
                .sort((a, b) => a - b)
                .map((id) => voidMap[id])
                .filter((s): s is string => typeof s === "string");
              if (voidOutgoing.length > 0) {
                await link.sendBestEffort(NMEAGenerator.locationMessage(voidOutgoing), 200);
              }
            }
            await link.sendReset();
            resetSent = true;
            this.emitEvent("iap2_link_reset_sent", { reason });
            await delay(50);
          }
          return {
            kind: "reconnectRequested",
            reason,
            packetCount: snapshot.packetsAcknowledged,
          };
        }

        const now = Date.now();
        if (deadline !== null && now >= deadline) {
          if (virtual && (!snapshot.identified || !snapshot.authenticated)) {
            throw new IAP2LinkError("timeout", "Accessory identification/authentication timed out");
          }
          break;
        }
        if ((!snapshot.authenticated || (virtual && !snapshot.identified)) && now >= authDeadline) {
          throw new IAP2LinkError("timeout", "Accessory identification/authentication timed out");
        }

        let pollSliceMs = virtual ? 150 : 1000;
        if (
          configuration.mode === "send" &&
          snapshot.identified &&
          snapshot.authenticated &&
          activeSentences.size > 0
        ) {
          if (this.pendingKalmanReset) {
            pollSliceMs = 15;
          } else {
            const burstActive = !this.coreLocationConfirmed && now < this.fastBurstUntil;
            let nextDue = now + 1000;
            for (const id of activeSentences) {
              const last = lastSent.get(id);
              const requiredMs = burstActive
                ? 200
                : Math.max(configuration.intervalSeconds * 1000, minIntervalsMs.get(id) ?? 250);
              const candidate = last !== undefined ? last + requiredMs : now;
              if (candidate < nextDue) nextDue = candidate;
            }
            pollSliceMs = Math.min(pollSliceMs, Math.max(20, nextDue - now));
          }
        }
        if (deadline !== null) {
          pollSliceMs = Math.min(pollSliceMs, Math.max(25, deadline - now));
        }

        const message = await link.receive(pollSliceMs);
        if (virtual && this.cancelled) break;
        if (message) {
          const fields = IAP2Parameter.parseParameters(message.body);
          this.emitEvent("message", {
            identifier: `0x${message.identifier.toString(16).padStart(4, "0")}`,
            parameters: fields.map((f) => ({ id: f.identifier, bytes: f.data.length })),
          });

          switch (message.identifier) {
            case 0x1d00: {
              const idMsg = NMEAGenerator.identificationMessage();
              await link.send(idMsg);
              break;
            }
            case 0x1d02: {
              snapshot.identified = true;
              this.onSnapshot({ ...snapshot });
              this.emitEvent("identification_accepted");
              break;
            }
            case 0x1d03: {
              const rejectedIds = fields.map((f) => f.identifier);
              throw new IAP2LinkError("protocol", `Identification rejected: [${rejectedIds.join(", ")}]`);
            }
            case 0xaa00: {
              const certBody = IAP2Parameter.encode(0, mfiSigner.certificateContainerData);
              this.emitEvent("auth_cert_sent", {
                bytes: mfiSigner.certificateContainerData.length,
                cert_count: mfiSigner.certificateCount,
                leaf: mfiSigner.leafSubjectSummary,
              });
              await link.send(new IAP2Message(0xaa01, certBody));
              break;
            }
            case 0xaa02: {
              const challenges = fields.filter((f) => f.identifier === 0).map((f) => f.data);
              if (challenges.length !== 1) {
                throw new IAP2LinkError("protocol", "Invalid authentication challenge parameters");
              }
              const signature = mfiSigner.signChallenge(challenges[0]);
              const selfVerified = mfiSigner.verifyRawSignature(signature, challenges[0]);
              this.emitEvent("auth_challenge_signed", {
                challenge_bytes: challenges[0].length,
                signature_bytes: signature.length,
                self_verified: selfVerified,
              });
              if (!selfVerified) {
                throw new IAP2LinkError("protocol", "Local MFi signature self-verification failed before 0xAA03");
              }
              const sigBody = IAP2Parameter.encode(0, signature);
              await link.send(new IAP2Message(0xaa03, sigBody));
              break;
            }
            case 0xaa05: {
              snapshot.authenticated = true;
              snapshot.lastError = null;
              this.onSnapshot({ ...snapshot });
              this.emitEvent("authentication_succeeded");
              this.onAuthenticated?.();
              break;
            }
            case 0xaa04: {
              throw new IAP2LinkError(
                "protocol",
                `Accessory authentication failed (0xAA04)：iOS iap2d 拒绝了 MFi 证书或签名（${mfiSigner.leafSubjectSummary}, ${mfiSigner.certificateContainerData.length}B）`,
              );
            }
            case 0xfffa: {
              activeSentences = new Set(
                fields
                  .filter((f) => f.identifier === 1 || f.identifier === 2)
                  .map((f) => f.identifier),
              );
              minIntervalsMs.clear();
              const minIntervalsLog: Record<string, number> = {};
              for (const field of fields) {
                if ((field.identifier === 0x8001 || field.identifier === 0x8002) && field.data.length === 4) {
                  const ms = readU32BE(field.data, 0);
                  const sid = field.identifier - 0x8000;
                  minIntervalsMs.set(sid, Math.max(200, ms));
                  minIntervalsLog[String(sid)] = ms;
                }
              }
              lastSent.clear();
              this.triggerFastBurst(15.0);
              snapshot.activeSentences = [...activeSentences].sort((a, b) => a - b);
              this.onSnapshot({ ...snapshot });
              this.emitEvent("location_requested", {
                sentences: snapshot.activeSentences,
                min_intervals_ms: minIntervalsLog,
              });
              this.onLocationRequested?.();
              if (sawLocationStopped) {
                sawLocationStopped = false;
                this.onSubscriptionRestarted?.();
              }
              break;
            }
            case 0xfffc: {
              sawLocationStopped = true;
              activeSentences.clear();
              snapshot.activeSentences = [];
              this.onSnapshot({ ...snapshot });
              this.emitEvent("location_stopped");
              this.onLocationStopped?.();
              break;
            }
            default:
              break;
          }
        }

        if (
          configuration.mode === "send" &&
          snapshot.identified &&
          snapshot.authenticated &&
          activeSentences.size > 0 &&
          !this.cancelled
        ) {
          if (this.pendingKalmanReset) {
            this.pendingKalmanReset = false;
            lastSent.clear();
            const voidMap = NMEAGenerator.voidLocationSentences();
            const voidOutgoing = [...activeSentences]
              .sort((a, b) => a - b)
              .map((id) => voidMap[id])
              .filter((s): s is string => typeof s === "string");
            if (voidOutgoing.length > 0) {
              await link.send(NMEAGenerator.locationMessage(voidOutgoing)).catch(() => undefined);
              this.emitEvent("kalman_reset_void_sent");
              await delay(50);
            }
          }

          if (virtual && this.cancelled) break;
          const tickNow = Date.now();
          const burstActive = !this.coreLocationConfirmed && tickNow < this.fastBurstUntil;
          const due = [...activeSentences]
            .sort((a, b) => a - b)
            .filter((id) => {
              const last = lastSent.get(id);
              const requiredMs = burstActive
                ? 200
                : Math.max(configuration.intervalSeconds * 1000, minIntervalsMs.get(id) ?? 250);
              return last === undefined || tickNow - last >= requiredMs;
            });

          if (due.length > 0) {
            const baseTarget = this.locationBox.get();
            let outgoingTarget = configuration.microJitterEnabled
              ? CoordinateTransform.applyMicroJitter(baseTarget, 0.6)
              : { ...baseTarget };
            if (this.burstMotionPacketsRemaining > 0) {
              this.burstMotionPacketsRemaining -= 1;
              if (outgoingTarget.speedKnots === 0) {
                outgoingTarget = { ...outgoingTarget, speedKnots: 0.4 };
              }
            }
            const sentenceMap = NMEAGenerator.locationSentences(outgoingTarget, new Date(), {
              hdop: 0.5,
              fixQuality: 2,
            });
            const outgoing = due.map((id) => sentenceMap[id]).filter((s): s is string => typeof s === "string");
            const locMsg = NMEAGenerator.locationMessage(outgoing);
            await link.send(locMsg);

            for (const id of due) lastSent.set(id, tickNow);
            snapshot.packetsAcknowledged += 1;
            snapshot.lastError = null;
            this.onSnapshot({ ...snapshot });

            if (snapshot.packetsAcknowledged === 1 || snapshot.packetsAcknowledged % 10 === 0) {
              this.emitEvent("location_link_acknowledged", {
                count: snapshot.packetsAcknowledged,
                lat: outgoingTarget.latitude.toFixed(6),
                lon: outgoingTarget.longitude.toFixed(6),
                alt: outgoingTarget.altitude.toFixed(1),
                nmea: outgoing.map((item) => item.trim()),
              });
            }
          }
        }
      }

      if ((this.cancelled || virtual) && snapshot.authenticated) {
        // 停止三步柔和退位（同步上游 v1.0.2）：
        // 1) 向真实回落坐标发送高误差 (HDOP=35.0) 劣化报文让室内 Wi-Fi/蜂窝优先接管；
        // 2) 发送无效定位报文 (quality=0 / V)；
        // 3) 发送 iAP2 RST 通知系统立即卸载外设源。
        if (activeSentences.size > 0 && (!virtual || snapshot.packetsAcknowledged > initialPacketCount)) {
          const sortedIds = [...activeSentences].sort((a, b) => a - b);
          const degradeLoc = this.fallbackRealLocation ?? this.locationBox.get();
          const degradedMap = NMEAGenerator.locationSentences(degradeLoc, new Date(), {
            hdop: 35.0,
            fixQuality: 1,
          });
          const degradedOutgoing = sortedIds
            .map((id) => degradedMap[id])
            .filter((s): s is string => typeof s === "string");
          if (degradedOutgoing.length > 0 && (!virtual || this.fallbackRealLocation)) {
            await link.sendBestEffort(NMEAGenerator.locationMessage(degradedOutgoing), 200);
            this.emitEvent("location_degraded_sent", {
              hdop: 35.0,
              sentences: sortedIds,
            });
            await delay(40);
          }

          const voidMap = NMEAGenerator.voidLocationSentences();
          const voidOutgoing = sortedIds
            .map((id) => voidMap[id])
            .filter((s): s is string => typeof s === "string");
          if (voidOutgoing.length > 0) {
            await link.sendBestEffort(NMEAGenerator.locationMessage(voidOutgoing), 200);
            this.emitEvent("location_void_sent", { sentences: sortedIds });
            await delay(40);
          }
        }
        await link.sendReset();
        resetSent = true;
        this.emitEvent("iap2_link_reset_sent");
        await delay(40);
      }

      this.emitEvent("finished", {
        identified: snapshot.identified,
        authenticated: snapshot.authenticated,
        location_packets_acknowledged: snapshot.packetsAcknowledged,
      });
      if (!virtual && !keepRunningOnExit) {
        snapshot.isRunning = false;
        this.onSnapshot({ ...snapshot });
      }
      return { kind: "completed", packetCount: snapshot.packetsAcknowledged };
    } catch (error) {
      if (this.cancelled) {
        this.emitEvent("stopped", { reason: "user_cancelled" });
        if (!virtual && !keepRunningOnExit) {
          snapshot.isRunning = false;
          this.onSnapshot({ ...snapshot });
        }
        return { kind: "completed", packetCount: snapshot.packetsAcknowledged };
      }

      const message = error instanceof Error ? error.message : String(error);
      const isFatal = message.includes("0xAA04") || message.includes("Identification rejected");
      if (isFatal || !keepRunningOnExit) {
        snapshot.lastError = message;
        this.emitEvent("error", { detail: message }, true);
        snapshot.isRunning = false;
        if (!virtual) this.onSnapshot({ ...snapshot });
        return isFatal
          ? { kind: "fatalError", error: message }
          : {
              kind: "recoverableError",
              error: message,
              didSendPackets: snapshot.packetsAcknowledged > initialPacketCount,
              packetCount: snapshot.packetsAcknowledged,
            };
      }
      return {
        kind: "recoverableError",
        error: message,
        didSendPackets: snapshot.packetsAcknowledged > initialPacketCount,
        packetCount: snapshot.packetsAcknowledged,
      };
    } finally {
      if (virtual && snapshot.linkReady && !resetSent) await link.sendReset();
      await link.close().catch(() => undefined);
      this.activeLink = null;
    }
  }
}
