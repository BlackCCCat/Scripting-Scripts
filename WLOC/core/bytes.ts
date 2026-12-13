// DTX 消息编解码。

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

export function u32le(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value >>> 0, true);
  return out;
}

export function i32le(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setInt32(0, value, true);
  return out;
}

export function f64le(value: number): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setFloat64(0, value, true);
  return out;
}

export function readU32LE(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset).getUint32(offset, true);
}

export function readI32LE(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset).getInt32(offset, true);
}

export function readU16LE(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset).getUint16(offset, true);
}
