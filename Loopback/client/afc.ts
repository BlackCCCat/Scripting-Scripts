// Upload subset for hosts without DeviceServices.connect. The caller supplies
// a checked-in AFC stream and owns the unique staging path and its cleanup.
export interface UploadClient {
  readDirectory(path: string): Promise<string[]>
  makeDirectory(path: string): Promise<void>
  remove(path: string): Promise<void>
  upload(options: DeviceServices.TransferOptions): {
    result: Promise<{ bytesTransferred: number }>
    cancel(): void
  }
  close(): Promise<void>
}

export interface ServiceIO {
  readExact(size: number): Promise<Uint8Array>
  write(data: Uint8Array): Promise<void>
  close(): Promise<void>
  timed<T>(job: () => Promise<T>, timeout: number): Promise<T>
}

const encoder = new TextEncoder()
const magic = encoder.encode("CFA6LPAA")
const headerSize = 40
const op = { status: 1, data: 2, list: 3, remove: 8, mkdir: 9, open: 13, handle: 14, write: 16, close: 20 }
const view = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength)
function pathBytes(path: string) {
  if (!path || path.includes("\0")) throw new Error("AFC_INVALID_PATH")
  return encoder.encode(path + "\0")
}

export function uploadClient(io: ServiceIO, timeout: number): UploadClient {
  let sequence = 0
  function request(code: number, args: Uint8Array, expected = op.status, body?: Uint8Array) {
    return io.timed(async () => {
      const packet = new Uint8Array(headerSize + args.length)
      packet.set(magic)
      packet.set(args, headerSize)
      const header = view(packet)
      const id = ++sequence
      header.setUint32(8, packet.length + (body?.length ?? 0), true)
      header.setUint32(16, packet.length, true)
      header.setUint32(24, id, true)
      header.setUint32(32, code, true)
      await io.write(packet)
      if (body) await io.write(body)
      const response = await io.readExact(headerSize)
      const fields = view(response)
      const length = fields.getUint32(8, true)
      const split = fields.getUint32(16, true)
      const kind = fields.getUint32(32, true)
      if (!magic.every((byte, i) => response[i] === byte) || fields.getUint32(24, true) !== id ||
          [12, 20, 28, 36].some(offset => fields.getUint32(offset, true)) ||
          split < headerSize || split > length || length > 4 * 1024 * 1024) throw new Error("AFC_INVALID_HEADER")
      const data = await io.readExact(length - headerSize)
      if (kind === op.status) {
        if (data.length !== 8 || view(data).getUint32(4, true)) throw new Error("AFC_INVALID_STATUS")
        const status = view(data).getUint32(0, true)
        if (status) throw new Error(`AFC_${status}`)
      }
      if (kind !== expected) throw new Error("AFC_UNEXPECTED_REPLY")
      return data
    }, timeout)
  }

  async function upload({ localPath, remotePath, onProgress }: DeviceServices.TransferOptions, cancelled: () => boolean) {
    const stat = await FileManager.stat(localPath)
    if (!Number.isSafeInteger(stat.size) || stat.size <= 0) throw new Error("AFC_EMPTY_FILE")
    if (cancelled()) throw new Error("AFC_CANCELLED")
    const path = pathBytes(remotePath)
    const args = new Uint8Array(8 + path.length)
    args[0] = 3 // AFC_FOPEN_WRONLY
    args.set(path, 8)
    const handle = await request(op.open, args, op.handle)
    if (handle.length !== 8) throw new Error("AFC_INVALID_HANDLE")
    const file = FileEntity.openForReading(localPath)
    let sent = 0
    let last = 0
    try {
      while (sent < stat.size) {
        if (cancelled()) throw new Error("AFC_CANCELLED")
        const chunk = file.read(Math.min(128 * 1024, stat.size - sent)).toUint8Array()
        if (!chunk?.length) throw new Error("AFC_FILE_CHANGED")
        await request(op.write, handle, op.status, chunk)
        sent += chunk.length
        if (sent === stat.size || Date.now() - last >= 250) {
          onProgress?.({ bytesTransferred: sent, totalBytes: stat.size })
          last = Date.now()
        }
      }
    } finally {
      file.close()
    }
    await request(op.close, handle)
    const after = await FileManager.stat(localPath)
    if (after.size !== sent || after.modificationDate !== stat.modificationDate) throw new Error("AFC_FILE_CHANGED")
    return { bytesTransferred: sent }
  }

  return {
    async readDirectory(path) {
      const bytes = await request(op.list, pathBytes(path), op.data)
      return new TextDecoder().decode(bytes).split("\0").filter(Boolean)
    },
    async makeDirectory(path) { await request(op.mkdir, pathBytes(path)) },
    async remove(path) { await request(op.remove, pathBytes(path)) },
    upload(options) {
      let cancelled = false
      return {
        result: upload(options, () => cancelled),
        cancel() { cancelled = true; void io.close().catch(() => {}) },
      }
    },
    close: io.close,
  }
}
