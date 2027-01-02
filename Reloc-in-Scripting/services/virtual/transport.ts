// Local transport ported from Virtual Accessory Probe 1.2.0. Reloc owns the
// iAP2 handshake, MFi identity, data session, and location restoration.
import { Script } from "scripting";
import { concat } from "../../core/bytes";
import { IAP2Link } from "../../core/iap2_link";
import { delay, withTimeout, type ByteStream } from "../../core/stream";
import { getStrings, loadActiveLanguage } from "../../utils/i18n";
import type { PythonEndpoint } from "./python";

const echo = Uint8Array.of(0xff, 0x55, 2, 0, 0xee, 0x10);
type Client = { send<T>(selector: string, ...args: unknown[]): T };
const strings = () => getStrings(loadActiveLanguage()).virtual;

function accepted(value: unknown, label: string) {
  if (value !== true && value !== 1) throw new Error(label + " failed");
}

export class VirtualTransport implements ByteStream {
  private client?: Client;
  private connection?: string;
  private endpoint?: string;
  private bridge?: PythonEndpoint;
  private encode?: (data: Uint8Array) => unknown;
  private closing?: Promise<void>;
  private bytes: Uint8Array = new Uint8Array(0);
  private wake?: () => void;
  private error?: Error;
  private detected = false;
  private awaitingSyn = true;
  private closed = false;

  constructor(private readonly cancelled: () => boolean, private readonly progress: (text: string) => void) {}

  private check = () => {
    if (this.closed || this.cancelled()) throw new Error(strings().cancelled);
    if (this.error) throw this.error;
  };

  private fail = (error: Error) => {
    this.error ??= error;
    this.wake?.();
  };

  private receive = (chunk: Uint8Array) => {
    if (this.closed || this.error) return;
    if (this.bytes.length + chunk.length > 65536) return this.fail(new Error("iAP2 receive overflow"));
    this.bytes = concat(this.bytes, chunk);
    // Strip only leading detection replies. A delayed duplicate may precede
    // SYN+ACK in the same callback. Preserve every byte of the actual link.
    while (this.awaitingSyn && this.bytes.length >= 2) {
      if (this.detected && this.bytes[0] === 0xff && this.bytes[1] === 0x5a) {
        this.awaitingSyn = false;
        break;
      }
      if (this.bytes.length < echo.length) return;
      if (!echo.every((b, i) => this.bytes[i] === b)) return this.fail(new Error(strings().badEcho));
      this.detected = true;
      this.bytes = this.bytes.slice(echo.length);
    }
    this.wake?.();
  };

  async open(): Promise<void> {
    const labels = strings();
    try {
      this.check();
      this.progress(labels.preflight);
      const access = await Script.requestAccess({
        objcRuntime: labels.objcReason,
        pythonExecution: labels.pythonReason,
      });
      this.check();
      if (!access.includes("objcRuntime") || !access.includes("pythonExecution")) throw new Error(labels.permission);
      const tools = await import("./python");
      this.check();
      const info = await withTimeout(tools.python("check.py"), 15000, labels.busy);
      this.check();
      if (info.methods !== 7) throw new Error("CoreAccessories ABI mismatch");
      if (tools.needsPackage()) {
        this.progress(labels.installing);
        await tools.installPackage(this.check);
        this.check();
      }
      this.progress(labels.callback);
      await withTimeout(tools.python("endpoint.py", { mode: "selftest" }), 15000, labels.busy);
      this.check();
      // Resolve UIKit only for this method, after obtaining runtime permission.
      const { getClass, NSData } = require("UIKit") as typeof import("UIKit");
      const client = getClass("ACCTransportClient").send<Client>("sharedClient");
      if (!client?.send) throw new Error("ACCTransportClient.sharedClient unavailable");
      this.client = client;
      this.encode = data => NSData.dataWithData(data);
      const id = "dev.scripting.reloc." + crypto.randomUUID();
      const connection = client.send<string>("createConnectionWithType:andIdentifier:", 0, id);
      if (!connection || typeof connection !== "string") throw new Error("createConnection failed");
      this.connection = connection;
      this.bridge = new tools.PythonEndpoint();
      this.endpoint = await this.bridge.open(connection, id, this.receive, this.fail);
      this.check();
      if (!this.endpoint) throw new Error("createEndpoint failed");
      accepted(client.send("publishConnectionWithUUID:", connection), "publishConnection");
      this.progress(labels.detecting);
      for (let i = 0; i < 3 && !this.detected; i++) {
        if (i !== 1) await this.write(echo);
        const until = Date.now() + 1200;
        while (!this.detected && Date.now() < until) {
          this.check();
          await delay(20);
        }
      }
      this.check();
      if (!this.detected) throw new Error(labels.badEcho);
    } catch (error) {
      await this.close();
      throw error;
    }
  }

  async read(max: number): Promise<Uint8Array | null> {
    while (!this.closed && !this.error && (this.awaitingSyn || this.bytes.length === 0)) {
      await new Promise<void>(resolve => { this.wake = resolve; });
      this.wake = undefined;
    }
    if (this.error) throw this.error;
    if (this.closed) return null;
    const data = this.bytes.slice(0, max);
    this.bytes = this.bytes.slice(data.length);
    return data;
  }

  async write(data: Uint8Array): Promise<void> {
    // Allow recovery and RST writes during an orderly stop.
    if (this.error) throw this.error;
    if (this.closed || !this.endpoint || !this.client || !this.encode) throw new Error("Virtual endpoint closed");
    accepted(this.client.send("processIncomingData:forEndpointWithUUID:", this.encode(data), this.endpoint), "processIncomingData");
  }

  close() {
    return this.closing ??= this.release();
  }

  private async release() {
    this.closed = true;
    this.wake?.();
    try {
      await this.bridge?.close();
    } finally {
      if (this.client && this.connection) accepted(this.client.send("destroyConnectionWithUUID:", this.connection), "destroyConnection");
    }
  }
}

export async function verifyVirtualTransport(stream: VirtualTransport) {
  const link = new IAP2Link(stream);
  try {
    await stream.open();
    await link.handshake();
    await link.sendReset();
    await delay(40);
  } finally {
    await stream.close();
  }
}
