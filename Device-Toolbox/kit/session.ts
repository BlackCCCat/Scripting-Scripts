// 设备工具箱仅借用 Loopback 的隧道句柄。配对、回环、RSD 握手和重建均由 Loopback 负责。
import { debugLog, describeError } from "../core/debug";
import { concat } from "../core/bytes";
import { MAX_CHUNK, withTimeout, type ByteStream } from "../core/stream";
import { isNativeParseFailure, PlistServiceClient, RawPlistClient, type PlistClient } from "./lockdown";
import { borrowTunnel, type Tunnel } from "./loopback";
import { decodePlist, encodeXmlPlist, isPlistDict } from "./plist";

export type StatusReporter = (message: string) => void;

// 共享隧道一共最多四条 TCP 连接，工具箱最多同时占三条。
const MAX_SERVICE_CONNECTIONS = 3;

/**
 * 隧道被收掉了（不是程序出错）。
 *
 * 锁屏、熄屏、切网络时系统会把隧道关掉，挂在上面的长连接会以
 * `RSD_NETWORK_FAILURE` / `networkErrorCode=53`（连接被中止）报错。
 * 对实时监听那几页来说这是常事，不该当成红色报错吓人。
 */
export function isTunnelDropped(error: unknown): boolean {
  return /RSD_NETWORK_FAILURE|Loopback (?:session expired|handle closed)|隧道会话已结束|networkErrorCode=5[34]|transport-read|连接已关闭|已关闭的流/i.test(describeError(error));
}

// ── 会话 ──────────────────────────────────────────────────────────────────

/** 日志里用的短名：com.apple.mobile.installation_proxy.shim.remote → mobile.installation_proxy */
function shortServiceName(name: string): string {
  return name.replace(/^com\.apple\./, "").replace(/\.shim\.remote$/, "");
}

export class DeviceSession {
  private activeServices = 0;
  private readonly waiting: (() => void)[] = [];
  private statePending: Promise<boolean> | null = null;
  private closed = false;

  private constructor(
    private readonly tunnel: Tunnel,
    readonly services: Map<string, number>,
  ) {}

  static async open(log: StatusReporter): Promise<DeviceSession> {
    const { tunnel, services } = await borrowTunnel(log);
    return new DeviceSession(tunnel, services);
  }

  private async acquireSlot(): Promise<void> {
    if (this.activeServices < MAX_SERVICE_CONNECTIONS) {
      this.activeServices++;
      return;
    }
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  private releaseSlot(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.activeServices--;
  }

  hasService(name: string): boolean {
    return this.services.has(name);
  }

  /**
   * 借一条服务连接用完即还。连接按名额排队，签到（RSDCheckin）在这里做掉。
   *
   * **原生 plist 层解不动回包时，自动换一条裸帧连接把 `use` 重跑一遍**（判法见
   * `lockdown.ts` 的 `isNativeParseFailure`；真机上电池那棵树就是这样）。
   *
   * 只在**第一条请求就翻车**时重来：那会儿设备侧还没被这次调用改动过，重跑是安全的。
   * 已经收发过几轮再失败就不碰了——`use` 里可能已经写过东西，闷头重跑会做第二遍。
   *
   * 写操作（setIconState、Uninstall、RemoveProfile、电源那几条）理论上也可能在第一条就翻车，
   * 那时请求**可能已经被设备执行了**，只是回包读不回来。实际上碰不到：翻车的前提是回包大/怪到
   * 原生解析器啃不动，而写操作的回包就一个 `Status: Success`。真撞上了也无妨，这几条重做一遍
   * 都是幂等的（再写一次同样的布局、再删一次已经没了的东西、再发一次重启）。
   */
  async withService<T>(name: string, use: (client: PlistClient) => Promise<T>): Promise<T> {
    if (this.closed) throw new Error("会话已结束，请重新连接");
    const port = this.services.get(name);
    if (!port) throw new Error(`设备没有提供 ${name}。确认开发者模式开着。`);
    const label = shortServiceName(name);

    if (this.tunnel.kind === "bridge") return this.runPlistService(name, port, label, true, use, () => {});
    let sent = 0;
    try {
      return await this.runPlistService(name, port, label, false, use, (count) => {
        sent = count;
      });
    } catch (error) {
      if (!isNativeParseFailure(error) || sent > 1) throw error;
      debugLog("session", `${label} 原生 plist 层解不动回包，换裸帧重来：${describeError(error)}`);
      return await this.runPlistService(name, port, label, true, use, () => {});
    }
  }

  /**
   * 直接用**裸帧**后端借一条连接，不先试原生。
   *
   * 给「已经知道原生解不动」的场景用：`withService` 的自动退路只在第一条请求就翻车时管用，
   * 而批量查询（硬件树一次问十几个节点）往往是中间某一条才翻车、前面几条已经成功——
   * 那种情况下整批重跑既浪费又拿不到 fallback，应该由调用方挑出卡住的那几条，用这个重查。
   */
  async withRawPlistService<T>(name: string, use: (client: PlistClient) => Promise<T>): Promise<T> {
    if (this.closed) throw new Error("会话已结束，请重新连接");
    const port = this.services.get(name);
    if (!port) throw new Error(`设备没有提供 ${name}。确认开发者模式开着。`);
    return this.runPlistService(name, port, shortServiceName(name), true, use, () => {});
  }

  private async connectStream(name: string, port: number, label: string): Promise<ByteStream> {
    if (this.closed) throw new Error("会话已结束，请重新连接");
    const pending = this.tunnel.kind === "bridge"
      ? this.tunnel.handle.connect({ serviceName: name, timeout: 25000 })
      : this.tunnel.handle.connect({ port });
    try {
      const stream = await withTimeout<ByteStream>(pending, this.tunnel.kind === "bridge" ? 31000 : 10000, `${label} 连接超时`);
      if (this.closed) throw new Error("会话已结束，请重新连接");
      return stream;
    } catch (error) {
      void pending.then(late => late.close()).catch(() => undefined);
      throw error;
    }
  }

  /** `withService` 的一次尝试。`raw` 决定用哪个后端。 */
  private async runPlistService<T>(
    name: string,
    port: number,
    label: string,
    raw: boolean,
    use: (client: PlistClient) => Promise<T>,
    reportSent: (count: number) => void,
  ): Promise<T> {
    const queued = Date.now();
    if (this.activeServices >= MAX_SERVICE_CONNECTIONS) {
      debugLog("session", `${label} 等空闲连接（占用 ${this.activeServices}/${MAX_SERVICE_CONNECTIONS}，前面排着 ${this.waiting.length} 个）`);
    }
    await this.acquireSlot();
    const started = Date.now();
    if (started - queued > 100) debugLog("session", `${label} 排队 ${started - queued} ms 后拿到连接`);
    let client: PlistClient | null = null;
    let connection: ByteStream | null = null;
    try {
      if (this.closed) throw new Error("会话已结束，请重新连接");
      if (raw || this.tunnel.kind === "bridge") {
        connection = await this.connectStream(name, port, label);
        const stream = await withTimeout(rsdCheckinRaw(connection, label), 15000, `${label} 签到超时`);
        client = new RawPlistClient(stream, name);
      } else {
        client = await PlistServiceClient.open(this.tunnel.handle, name, port);
      }
      debugLog("session", `${label} 连接 + 签到 ${Date.now() - started} ms${raw ? "（裸帧）" : ""}`);
      return await use(client);
    } finally {
      reportSent(client?.sentMessages ?? 0);
      await client?.close();
      // 签到失败时连接尚未移交给 client。
      if (!client) await connection?.close().catch(() => undefined);
      this.releaseSlot();
      debugLog("session", `${label} 用完归还，共 ${Date.now() - started} ms`);
    }
  }

  /**
   * 借一条**裸**连接。DVT（dtservicehub）走的是 DTX 二进制协议，不是
   * 「RSDCheckin + plist」那一套，所以不能用 withService，得直接拿字节流。
   * 名额和超时的规矩与 withService 一致。
   */
  async withRawService<T>(name: string, use: (stream: ByteStream) => Promise<T>): Promise<T> {
    if (this.closed) throw new Error("会话已结束，请重新连接");
    const port = this.services.get(name);
    if (!port) throw new Error(`设备没有提供 ${name}。确认开发者模式开着、开发者磁盘镜像已挂载。`);
    const label = shortServiceName(name);
    await this.acquireSlot();
    const started = Date.now();
    let connection: ByteStream | null = null;
    try {
      connection = await this.connectStream(name, port, label);
      debugLog("session", `${label} 裸连接 ${Date.now() - started} ms`);
      return await use(connection);
    } finally {
      await connection?.close().catch(() => undefined);
      this.releaseSlot();
      debugLog("session", `${label} 用完归还，共 ${Date.now() - started} ms`);
    }
  }

  /**
   * 借一条已签到的裸连接。shim.remote 服务（streaming_zip_conduit、ATC 等）需要先
   * RSDCheckin 才接受数据，但它们的线协议不是 plist 一问一答，得拿裸字节流。
   * 照 `工具箱提示音` 的实现：先签到，再把多读的字节拼在流头部透出去。
   */
  async withCheckinRawService<T>(name: string, use: (stream: ByteStream) => Promise<T>): Promise<T> {
    if (this.closed) throw new Error("会话已结束，请重新连接");
    const port = this.services.get(name);
    if (!port) throw new Error(`设备没有提供 ${name}`);
    if (this.tunnel.kind !== "native") throw new Error("此功能需要原生 RSD 句柄。");
    const label = shortServiceName(name);
    await this.acquireSlot();
    const started = Date.now();
    let connection: VPNRSDConnection | null = null;
    try {
      connection = await withTimeout(this.tunnel.handle.connect({ port }), 10000, `${label} 连接超时`);
      const stream = await withTimeout(rsdCheckinRaw(connection, label), 15000, `${label} 签到超时`);
      debugLog("session", `${label} 签到+裸连接 ${Date.now() - started} ms`);
      return await use(stream);
    } finally {
      await connection?.close().catch(() => undefined);
      this.releaseSlot();
      debugLog("session", `${label} 用完归还，共 ${Date.now() - started} ms`);
    }
  }

  /**
   * 借一条 AFC 连接用完即还。内部先 adopt + checkin，再调用 openAFC。
   * 适用于需要读写 /var/mobile/Media/ 的场景。
   */
  async withAfcService<T>(name: string, use: (afc: DeviceServices.AFCClient) => Promise<T>): Promise<T> {
    if (this.closed) throw new Error("会话已结束，请重新连接");
    const port = this.services.get(name);
    if (!port) throw new Error(`设备没有提供 ${name}`);
    if (this.tunnel.kind !== "native") throw new Error("此功能需要原生 RSD 句柄。");
    const label = shortServiceName(name);
    await this.acquireSlot();
    const started = Date.now();
    let connection: VPNRSDConnection | null = null;
    let adopted: DeviceServices.Connection | null = null;
    let afc: DeviceServices.AFCClient | null = null;
    try {
      connection = await withTimeout(this.tunnel.handle.connect({ port }), 10000, `${label} 连接超时`);
      adopted = DeviceServices.adopt(connection, { maximumFrameBytes: 8 * 1024 * 1024 });
      await withTimeout(adopted.checkin(), 10000, `${label} 签到超时`);
      afc = await withTimeout(adopted.openAFC(), 10000, `${label} AFC 打开超时`);
      debugLog("session", `${label} AFC 就绪 ${Date.now() - started} ms`);
      return await use(afc);
    } finally {
      // adopt 之后 connection 归原生托管，afc.close 会一并收掉；
      // 若 adopt 之前就出错才需要直接关 connection。
      await afc?.close().catch(() => undefined);
      if (!adopted) await connection?.close().catch(() => undefined);
      this.releaseSlot();
      debugLog("session", `${label} AFC 用完归还，共 ${Date.now() - started} ms`);
    }
  }

  /** 隧道还通不通。锁屏、断网之后它会被系统收掉。同类查询只挂一个。 */
  isAlive(): Promise<boolean> {
    if (this.closed) return Promise.resolve(false);
    if (!this.statePending) {
      this.statePending = this.tunnel.handle
        .getState()
        .then((state) => !this.closed && state.state === "open")
        .catch(() => false)
        .finally(() => {
          this.statePending = null;
        });
    }
    return this.statePending;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.tunnel.handle.close().catch(() => undefined);
  }
}

// ── RSDCheckin 手工实现 ───────────────────────────────────────────────────────

/**
 * 对字节流手工走一遍 RSDCheckin 握手，照 `工具箱提示音/kit/lockdown.ts`
 * 的协议：4 字节大端长度 + XML plist `{Label:"", ProtocolVersion:"2", Request:"RSDCheckin"}`，
 * 然后读掉设备回来的两条回包（RSDCheckin + StartService）。
 * 多读的字节（如 ATC 开场推送）拼在返回流的前面，不丢。
 */
async function rsdCheckinRaw(conn: ByteStream, label: string): Promise<ByteStream> {
  let buf = new Uint8Array(0);

  async function absorb(): Promise<void> {
    const chunk = await conn.read(MAX_CHUNK);
    if (!chunk || chunk.length === 0) throw new Error(`${label} 签到：连接提前关闭`);
    const merged = new Uint8Array(buf.length + chunk.length);
    merged.set(buf);
    merged.set(chunk, buf.length);
    buf = merged;
  }

  async function readExact(n: number): Promise<Uint8Array> {
    while (buf.length < n) await absorb();
    const out = buf.subarray(0, n).slice();
    buf = buf.subarray(n).slice();
    return out;
  }

  // 发送签到消息
  const msg = encodeXmlPlist({ Label: "", ProtocolVersion: "2", Request: "RSDCheckin" });
  const hdr = new Uint8Array(4);
  new DataView(hdr.buffer).setUint32(0, msg.length, false);
  const frame = concat(hdr, msg);
  for (let offset = 0; offset < frame.length; offset += MAX_CHUNK) {
    await conn.write(frame.subarray(offset, Math.min(offset + MAX_CHUNK, frame.length)));
  }

  // 读掉两条回包（RSDCheckin ack + StartService）
  for (let i = 0; i < 2; i++) {
    const lenBuf = await readExact(4);
    const len = new DataView(lenBuf.buffer as ArrayBuffer).getUint32(0, false);
    if (len === 0 || len > 8 * 1024 * 1024) throw new Error(`${label} 签到回包长度异常：${len}`);
    const reply = decodePlist(await readExact(len));
    if (!isPlistDict(reply) || reply.Request !== (i === 0 ? "RSDCheckin" : "StartService") ||
        reply.Error || reply.EnableServiceSSL) {
      throw new Error(`${label} 服务签到失败`);
    }
  }

  // buf 里剩余的是签到期间多读的字节（如 ATC 开场推送），透到流头部
  let head = buf;
  let headPos = 0;
  return {
    read: async (max: number): Promise<Uint8Array | null> => {
      if (headPos < head.length) {
        const take = Math.min(max, head.length - headPos);
        const out = head.subarray(headPos, headPos + take).slice();
        headPos += take;
        if (headPos >= head.length) head = new Uint8Array(0);
        return out;
      }
      return conn.read(max);
    },
    write: (data: Uint8Array) => conn.write(data),
    close: () => conn.close(),
  };
}
