import { tr } from "../core/i18n";
// 全脚本共用的那一个设备会话。
//
// 放在模块级、不放进组件 state：各个页面都要借它，而页面里的回调拿到的常常是
// 首帧那份闭包——从这里现取，永远拿到的是最新的会话。
//
// 会话不在就建，建好了一直留着；隧道被系统收掉（锁屏、断网）时下一次取用会发现，
// 自动重建。同一时刻只会有一次建立在跑。
//
// 各功能页进来都会顺手建会话，首页靠 subscribe 跟着刷新「已连接 / 未连接」，
// 不然从功能页回来，首页还显示进去之前的状态。

import { debugMessage, describeError } from "../core/debug";
import { DeviceSession, type StatusReporter } from "./session";

type ConnectionListener = (connected: boolean) => void;

class DeviceHub {
  private session: DeviceSession | null = null;
  private generation = 0;
  private opening: Promise<DeviceSession> | null = null;
  private readonly listeners = new Set<ConnectionListener>();

  /** 首页摘要只能借用已连接的会话，不能触发配对或重连。 */
  get current(): DeviceSession | null {
    return this.session;
  }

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

  private setSession(session: DeviceSession | null): void {
    this.session = session;
    for (const listener of this.listeners) listener(session !== null);
  }

  get(log: StatusReporter = () => {}): Promise<DeviceSession> {
    if (this.opening) return this.opening;
    const generation = this.generation;
    const pending = this.open(generation, log).finally(() => {
      if (this.opening === pending) this.opening = null;
    });
    this.opening = pending;
    return pending;
  }

  private async open(generation: number, log: StatusReporter): Promise<DeviceSession> {
    const current = this.session;
    if (current) {
      const alive = await current.isAlive();
      if (generation !== this.generation) throw new Error(tr("连接已取消"));
      if (alive) return current;
      this.setSession(null);
      await current.close();
      if (generation !== this.generation) throw new Error(tr("连接已取消"));
    }
    const session = await DeviceSession.open(log);
    // 等待 Loopback 的过程中可能已经断开，不能让迟到的结果替换新会话。
    if (generation !== this.generation) {
      await session.close();
      throw new Error(tr("连接已取消"));
    }
    this.setSession(session);
    return session;
  }

  /**
   * 核对隧道还在不在，不在就改成「未连接」。**不重连。**
   *
   * 给首页 Tab 用：那个界面常驻，切走的几分钟里隧道可能被系统收掉，
   * 切回来不核对的话会一直显示「已连接」，点进功能页才发现不是。
   */
  async refresh(): Promise<void> {
    const current = this.session;
    if (!current || this.opening || (await current.isAlive())) return;
    if (this.session !== current || this.opening) return;
    debugMessage("hub", "回到前台核对：隧道已不在");
    await this.disconnect();
  }

  async disconnect(): Promise<void> {
    this.generation++;
    this.opening = null;
    const current = this.session;
    if (!current) return;
    // 先通知再关：界面立刻显示未连接，不用等隧道收完
    this.setSession(null);
    await current.close().catch((error) => debugMessage("hub", "关闭会话出错 {0}", describeError(error)));
  }
}

export const deviceHub = new DeviceHub();
