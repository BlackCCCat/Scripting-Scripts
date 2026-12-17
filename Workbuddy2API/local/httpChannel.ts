import type { Socket } from "node:net"
import type { Operations } from "./httpRuntime"

export type Frame =
  | { type: "hello"; key: string }
  | { type: "ready"; proof: string; idleSince: number | null }
  | { type: "failed"; message: string }
  | { type: "checkIdle" }
  | { type: "activity"; idleSince: number | null; checked?: boolean }
  | { type: "call"; id: number; op: keyof Operations; args: unknown[] }
  | { type: "result"; id: number; value?: unknown; error?: string }

// 单条回环连接。头部仅传控制信息，正文与 SSE 字节直接传输，不做 Base64 或二次 JSON 编码。
const MAX_META = 512 * 1024
const MAX_DATA = 24 * 1024 * 1024
export function channel(socket: Socket, receive: (frame: Frame, data?: Uint8Array) => void) {
  const prefix = Buffer.alloc(8)
  let meta: Buffer | undefined, data: Uint8Array | undefined, offset = 0
  let handshake = true
  socket.on("error", () => socket.destroy())
  socket.on("data", raw => {
    const bytes = typeof raw === "string" ? Buffer.from(raw) : raw
    try {
      let cursor = 0
      while (cursor < bytes.length) {
        const target = data ?? meta ?? prefix
        const n = Math.min(target.length - offset, bytes.length - cursor)
        target.set(bytes.subarray(cursor, cursor + n), offset)
        cursor += n
        offset += n
        if (offset !== target.length) continue
        offset = 0
        if (!meta) {
          const size = prefix.readUInt32LE(0)
          if (handshake && (size > 4096 || prefix.readUInt32LE(4))) throw new Error("控制通道握手无效")
          if (!size || size > MAX_META || prefix.readUInt32LE(4) > MAX_DATA) throw new Error("控制通道数据过大")
          meta = Buffer.allocUnsafe(size)
        } else if (!data && prefix.readUInt32LE(4)) {
          data = new Uint8Array(prefix.readUInt32LE(4))
        } else {
          const message = JSON.parse(meta.toString("utf8"))
          const body = data
          meta = data = undefined
          receive(message, body)
          if (socket.destroyed) return
          handshake = false
        }
      }
    } catch { socket.destroy() }
  })

  // 不能交叉写入两笔请求，也不能超过 Scripting 单连接的写队列上限。
  let writes = Promise.resolve()
  return (frame: Frame, body?: Uint8Array) => {
    if (socket.destroyed) return
    writes = writes.then(async () => {
      const json = JSON.stringify(frame)
      const size = Buffer.byteLength(json)
      if (size > MAX_META || (body?.length ?? 0) > MAX_DATA) throw new Error("控制通道数据过大")
      // 小块流数据与帧头只写一次。大正文保持独立，避免额外的整块复制。
      const inline = body && body.length <= 16 * 1024
      const header = Buffer.allocUnsafe(8 + size + (inline ? body.length : 0))
      header.writeUInt32LE(size, 0)
      header.writeUInt32LE(body?.length ?? 0, 4)
      header.write(json, 8, size, "utf8")
      if (inline) header.set(body, 8 + size)
      const head = new Uint8Array(header.buffer, header.byteOffset, header.length)
      for (const part of body && !inline ? [head, body] : [head]) {
        for (let at = 0; at < part.length; at += 64 * 1024) {
          if (socket.destroyed) return
          await new Promise<void>((resolve, reject) =>
            socket.write(part.subarray(at, at + 64 * 1024), err => err ? reject(err) : resolve()))
        }
      }
    }).catch(() => { socket.destroy() })
  }
}
