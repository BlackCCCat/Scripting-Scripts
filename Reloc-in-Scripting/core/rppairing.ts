import { concat, fromUtf8, readU16BE, u16be, utf8 } from "./bytes";
import { BufferedReader, writeAll, type ByteStream } from "./stream";

const FRAME_MAGIC = utf8("RPPairing");

export class RpPairingSocket {
  private sequence = 0;
  private readonly reader: BufferedReader;

  constructor(
    private readonly stream: ByteStream,
    private readonly originatedBy: "host" | "device" = "host",
  ) {
    this.reader = new BufferedReader(stream);
  }

  private async sendFrame(value: unknown): Promise<void> {
    const body = utf8(JSON.stringify(value));
    if (body.length > 0xffff) throw new Error("RPPairing 帧超过 65535 字节");
    await writeAll(this.stream, concat(FRAME_MAGIC, u16be(body.length), body));
  }

  async sendPlain(value: unknown): Promise<void> {
    await this.sendFrame({
      message: { plain: { _0: value } },
      originatedBy: this.originatedBy,
      sequenceNumber: this.sequence,
    });
    this.sequence += 1;
  }

  async receive(): Promise<any> {
    const magic = await this.reader.readExact(FRAME_MAGIC.length);
    for (let i = 0; i < FRAME_MAGIC.length; i++) {
      if (magic[i] !== FRAME_MAGIC[i]) {
        throw new Error(`不是 RemotePairing 服务（帧头为 ${fromUtf8(magic).replace(/[^\x20-\x7e]/g, ".")}）`);
      }
    }
    const length = readU16BE(await this.reader.readExact(2), 0);
    const body = await this.reader.readExact(length);
    const json = JSON.parse(fromUtf8(body));
    const plain = json?.message?.plain?._0;
    return plain !== undefined ? plain : json?.message;
  }

  close(): Promise<void> {
    return this.stream.close();
  }
}
