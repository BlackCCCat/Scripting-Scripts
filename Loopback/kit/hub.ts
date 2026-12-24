// 全脚本共用的那一个设备会话。
//
// 放在模块级、不放进组件 state：各个页面都要借它，而页面里的回调拿到的常常是
// 首帧那份闭包——从这里现取，永远拿到的是最新的会话、配对记录和设置。
//
// 会话不在就建，建好了一直留着；隧道被系统收掉（锁屏、断网）时下一次取用会发现，
// 自动重建。同一时刻只会有一次建立在跑。
//
// 各功能页进来都会顺手建会话，首页靠 subscribe 跟着刷新「已连接 / 未连接」，
// 不然从功能页回来，首页还显示进去之前的状态。

import {
  openDirectTunnel,
  resolveConnectionRoute,
  verifyLockdownOnce,
  type ConnectionRoute,
  type LockdownVerifyResult,
} from "./direct/session";
import { lockdownSummary } from "./pairingFiles";
import { backendTitle, candidates, skipEngine, selectedBackend, missingBackend, type Backend } from "./backend";
import type { Tunnel } from "./bridge";
import { ended } from "./python";
import { VpnUnsupportedError, vpnSupport } from "./apiSupport";
import { debugLog, describeError } from "../core/debug";
import { loadPairing, type PairingRecord } from "../core/pairing";
import { HOLDER_RENEW_MS, claimHolder, holderText, readHolder, releaseHolder, selfName } from "../core/shared";
import { withLinkHint } from "./network";
import { tx } from "../core/i18n";
import { DeviceSession, TransportError, type StatusReporter } from "./session";
import { autoDirectWithoutWifi, loadConnectionSettings } from "./settings";
import { VPNPreparationError } from "./vpn";

type ConnectionListener = (connected: boolean) => void;

export type Session = DeviceSession | Tunnel;

class DeviceHub {
  private session: Session | null = null;
  private pending = 0;
  private queue = Promise.resolve();

  get current() { return this.session; }
  get busy() { return this.pending > 0 || this.verifyingDirect; }
  get verifying() { return this.verifyingDirect; }
  private opening?: Backend;
  private openingDirect = false;
  private verifyingDirect = false;
  get isDirect() {
    return (this.session?.backend === "python" && this.session.engine === "lockdown") || this.openingDirect;
  }
  get transport(): Backend | "lockdown" {
    if (this.session?.backend === "python") return this.session.engine;
    if (this.openingDirect) return "lockdown";
    return this.session?.backend ?? this.opening ?? selectedBackend();
  }
  get backend(): Backend {
    if (this.session?.backend === "python" && this.session.engine !== "lockdown") return this.session.engine;
    if (this.session?.backend === "native") return "native";
    return this.opening ?? selectedBackend();
  }

  private notify() {
    for (const listener of this.listeners) listener(this.connected);
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    this.pending++;
    const result = this.queue.then(job).finally(() => {
      this.pending--;
      this.notify();
    });
    this.queue = result.then(() => undefined, () => undefined);
    this.notify();
    return result;
  }
  private readonly listeners = new Set<ConnectionListener>();
  /** 占用标记的续租定时器。 */
  private lease: number | null = null;

  /** 当前已连上（不保证隧道此刻还活着，取用时会再确认）。 */
  get connected(): boolean {
    return this.session !== null;
  }

  /** 会话建立、断开时回调。返回取消订阅的函数，直接交给 useEffect 当清理。 */
  subscribe(listener: ConnectionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private setSession(session: Session | null): void {
    this.session = session;
    if (session) this.startLease();
    else this.stopLease();
    if (session?.backend === "python") {
      const finish = (error?: unknown) => {
        if (this.session !== session) return;
        this.setSession(null);
        ended(error);
      };
      void session.finished.then(() => finish(), finish);
    }
    this.notify();
  }

  /**
   * 在共享域登记「隧道被本脚本占着」，并定时续租。
   *
   * 登记是自愿的，不是锁——别的脚本照样开得了隧道。有这一笔，别人连不上时
   * 能说清被谁占着，而不是只给一句协议层的报错。
   */
  private startLease(): void {
    claimHolder(selfName());
    if (this.lease !== null) return;
    this.lease = setInterval(() => claimHolder(selfName()), HOLDER_RENEW_MS);
  }

  private stopLease(): void {
    if (this.lease !== null) {
      clearInterval(this.lease);
      this.lease = null;
    }
    releaseHolder(selfName());
  }

  currentRoute(): ConnectionRoute {
    const archive = lockdownSummary();
    return resolveConnectionRoute({
      lockdownSelected: false,
      source: loadConnectionSettings().source,
      autoDirect: autoDirectWithoutWifi(),
      hasLockdownRecord: !!archive && !archive.unreadable,
    });
  }

  private async openDirectSession(log: StatusReporter, signal?: AbortSignal): Promise<Session> {
    this.openingDirect = true;
    this.notify();
    try {
      const session = await openDirectTunnel({ signal, onStep: log });
      this.setSession(session);
      return session;
    } finally {
      this.openingDirect = false;
      this.notify();
    }
  }

  get(log: StatusReporter = () => {}, preferred?: Backend): Promise<Session> {
    return this.enqueue(async () => {
      await this.checkCurrent();
      if (this.session) {
        if (preferred && (this.isDirect || this.backend !== preferred)) {
          throw new Error("请先断开当前隧道 / Disconnect the current tunnel first");
        }
        return this.session;
      }
      if (!preferred) {
        const route = this.currentRoute();
        if (route.kind === "error") throw new Error(route.message);
        if (route.kind === "direct") return this.openDirectSession(log);
      }
      return this.open(log, preferred);
    });
  }

  openDirect(log: StatusReporter = () => {}, signal?: AbortSignal): Promise<Session> {
    return this.enqueue(async () => {
      await this.checkCurrent();
      if (this.session) {
        if (this.isDirect) return this.session;
        throw new Error("请先断开当前隧道 / Disconnect the current tunnel first");
      }
      return this.openDirectSession(log, signal);
    });
  }

  verifyDirect(options: {
    signal?: AbortSignal;
    timeoutMs?: number;
    onStep?: (result: LockdownVerifyResult) => void;
  } = {}): Promise<LockdownVerifyResult> {
    return this.enqueue(async () => {
      await this.checkCurrent();
      if (this.session) {
        throw new Error("请先断开当前隧道 / Disconnect the current tunnel first");
      }
      this.verifyingDirect = true;
      this.notify();
      try {
        return await verifyLockdownOnce(options);
      } finally {
        this.verifyingDirect = false;
        this.notify();
      }
    });
  }

  verify(log: StatusReporter) {
    return this.enqueue(async () => {
      await this.checkCurrent();
      if (this.session) return;
      await this.open(log);
      await this.closeCurrent();
    });
  }

  async getNative(log: StatusReporter = () => {}) {
    if (this.isDirect || this.backend !== "native") throw new Error("此操作需要原生 RSD / Native RSD required");
    const session = await this.get(log, "native");
    if (session.backend !== "native") throw new Error("Native RSD unavailable");
    return session;
  }

  private async open(log: StatusReporter, preferred?: Backend, candidate?: PairingRecord): Promise<Session> {
    const order = candidates(preferred);
    try {
      for (const [index, backend] of order.entries()) {
        this.opening = backend;
        this.notify();
        const next = order[index + 1];
        try {
          return await this.attempt(backend, log, candidate);
        } catch (e) {
          if (!(e instanceof TransportError) || /cancel|denied|permission|not authorized|取消|权限|拒绝授权/i.test(e.message)) throw e;
          if (!next) throw await withLinkHint(e);
          skipEngine(backend);
          debugLog("fallback", backend, e.message, next);
          log(tx(backendTitle(backend) + " 连接失败，尝试 " + backendTitle(next),
            backendTitle(backend) + " failed. Trying " + backendTitle(next)));
        }
      }
      throw new Error("No RSD method available");
    } finally { this.opening = undefined; }
  }

  private async attempt(backend: Backend, log: StatusReporter, candidate?: PairingRecord): Promise<Session> {
    const missing = missingBackend(backend);
    if (missing.length) throw new VpnUnsupportedError(missing);
    try {
      if (!candidate && backend === "native") {
        const existing = await vpnSupport().rsd.attachRSDTunnel!();
        if (existing) {
          const session = await DeviceSession.attach(existing, log);
          this.setSession(session);
          return session;
        }
      }
      const record = candidate ?? loadPairing();
      if (!record) throw new Error("请先配对 / Pair the device first");
      const session = await DeviceSession.open(record, loadConnectionSettings(), backend, log);
      this.setSession(session);
      return session;
    } catch (error) {
      if (error instanceof TransportError) throw error;
      // Preparation/permission/version failures must not be disguised as a stale holder warning.
      if (error instanceof VPNPreparationError || error instanceof VpnUnsupportedError) throw error;
      /*
        失败了先看看是不是被别的脚本占着——同时只能有一条隧道，这是最说得清的那种失败。
        标记只是自愿登记，没有也可能正被占着，所以查不到就按网络那条路继续说。
      */
      const occupied = holderText(readHolder(), selfName());
      if (occupied) throw new Error(occupied);
      // 蜂窝下 mDNS 找不到配对服务，这是另一个常见原因。统一在这里补上怎么办
      throw await withLinkHint(error);
    }
  }

  /**
   * 用一份**尚未保存**的配对记录建会话——配对完成后先验证再落盘，
   * 免得一份连不上的记录把钥匙串里能用的那份覆盖掉。
   */
  openWith(record: PairingRecord, log: StatusReporter) {
    return this.enqueue(async () => {
      await this.closeCurrent();
      return this.open(log, undefined, record);
    });
  }

  private async checkCurrent() {
    const current = this.session;
    if (current?.backend === "native" && !await current.isAlive()) await this.closeCurrent();
  }

  refresh() {
    if (!this.busy && this.session?.backend !== "native") return Promise.resolve();
    return this.enqueue(() => this.checkCurrent());
  }

  disconnect(sessionId?: string) {
    return this.enqueue(async () => {
      if (sessionId && this.session?.id !== sessionId) return false;
      await this.closeCurrent();
      return true;
    });
  }

  private async closeCurrent() {
    const current = this.session;
    if (!current) return;
    this.setSession(null);
    if (current.backend === "python") ended();
    await current.close().catch(error => debugLog("hub", "关闭会话出错", describeError(error)));
  }
}

export const deviceHub = new DeviceHub();
