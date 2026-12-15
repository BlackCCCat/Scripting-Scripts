import { tr } from "./i18n";

export function fromBase64(text: string): Uint8Array {
  const buf = Buffer.from(text, "base64");
  return new Uint8Array(buf.buffer as ArrayBuffer, buf.byteOffset, buf.byteLength);
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function fromUtf8(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

export function randomHex(byteCount: number): string {
  let out = "";
  for (let index = 0; index < byteCount; index++) {
    out += Math.floor(Math.random() * 256).toString(16).padStart(2, "0");
  }
  return out;
}

/**
 * 把运行时给的字节统一成 Uint8Array。
 * FileManager.readAsBytesSync 有时回 ArrayBuffer，原生 Data 带 toUint8Array()。
 */
export function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  const converted = (value as { toUint8Array?: () => Uint8Array } | null | undefined)?.toUint8Array?.();
  if (converted) return converted;
  throw new TypeError(tr("认不出的字节类型：{0}", Object.prototype.toString.call(value)));
}
