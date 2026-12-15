import type { DeviceSession, ServiceConnection } from "rsd-sdk"
import { tr } from "../../core/i18n"
import { debugLog } from "../../core/debug"
import { redactLog } from "../../core/redact"
import { BufferedReader, delay, MAX_CHUNK, StreamClosedError, withTimeout } from "../../core/stream"

const SERVICE = "com.apple.os_trace_relay.shim.remote"
const HEADER = 129
const LIMIT = 64 * 1024 * 1024
const levels: Record<number, string> = { 0: "Notice", 1: "Info", 2: "Debug", 3: "User", 16: "Error", 17: "Fault" }

export interface TraceRow {
  at: number
  pid: number
  process: string
  level: string
  image: string
  subsystem: string
  category: string
  message: string
}

export function hasTrace(session: DeviceSession) {
  return session.handshake.services.has(SERVICE)
}

// Format reference: pymobiledevice3/services/os_trace.py, _SyslogRecordHeader.
// Variable strings include their terminators. The process path has no size field.
export function parseTrace(bytes: Uint8Array, decoder = new TextDecoder()): TraceRow | null {
  if (bytes.length <= HEADER) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const end = bytes.indexOf(0, HEADER)
  if (end < 0) return null
  const image = view.getUint16(107, true), message = view.getUint16(109, true)
  const subsystem = view.getUint32(117, true), category = view.getUint32(121, true)
  let offset = end + 1
  if (offset + image + message + subsystem + category > bytes.length) return null
  function field(size: number) {
    const start = offset
    offset += size
    return decoder.decode(bytes.subarray(start, size && bytes[offset - 1] === 0 ? offset - 1 : offset))
  }
  const code = bytes[68]
  const micros = view.getUint32(63, true)
  if (micros >= 1_000_000) return null
  return {
    pid: view.getUint32(9, true),
    at: view.getUint32(55, true) * 1000 + Math.floor(micros / 1000),
    level: levels[code] ?? "0x" + code.toString(16),
    process: decoder.decode(bytes.subarray(HEADER, end)).split("/").pop() ?? "",
    image: field(image), message: field(message), subsystem: field(subsystem), category: field(category),
  }
}

// rsd-sdk 0.1.3 wraps a host exception as PROTOCOL/"Operation failed".
// Its non-enumerable Error.message is lost when cause is JSON-encoded.
function openingFailure(error: unknown) {
  const details = new Set<string>()
  let cause = error
  for (let depth = 0; depth < 5 && cause != null; depth++) {
    if (typeof cause !== "object") { details.add(String(cause)); break }
    const { code, message, cause: inner } = cause as { code?: unknown; message?: unknown; cause?: unknown }
    if (typeof code === "string" && code !== "PROTOCOL") details.add(code)
    if (typeof message === "string" && message !== "Operation failed") details.add(message)
    cause = inner
  }
  const reason = redactLog([...details].join(" · ").slice(0, 360)) || tr("服务未返回具体原因")
  const blocked = /denied|not authorized|permission|forbidden|expired|cancelled|aborted|拒绝访问|未授权|已结束|已取消/i.test(reason)
  const transient = /CDTunnel (?:channel unavailable|socket limit|TCP (?:connection refused|timeout))|ECONN(?:RESET|REFUSED)|EPIPE|connection reset|service closed during check-in/i.test(reason)
  return { reason, retry: transient && !blocked }
}

async function openTrace(session: DeviceSession, signal: AbortSignal) {
  for (let attempt = 1; ; attempt++) {
    if (signal.aborted) throw new StreamClosedError()
    try {
      return await session.openService(SERVICE, { checkin: true, label: "device-toolbox", signal, timeoutMs: 20000 })
    } catch (error) {
      if (signal.aborted) throw error
      const { reason, retry } = openingFailure(error)
      debugLog("os_trace", `open ${attempt} · ${reason}`)
      if (!retry || attempt >= 2) throw new Error(tr("打开系统日志服务失败（第 {0} 次）：{1}", attempt, reason))
      // WASM may keep a retiring TCP socket for up to two seconds.
      await delay(/socket limit/i.test(reason) ? 2100 : 450)
    }
  }
}

async function withTrace<T>(session: DeviceSession, signal: AbortSignal, request: Record<string, string | number>,
  work: (reader: BufferedReader) => Promise<T>): Promise<T> {
  if (!hasTrace(session)) throw new Error(tr("当前隧道没有提供系统日志服务。"))
  const conn = await openTrace(session, signal)
  const abort = () => { void conn.close().catch(() => undefined) }
  signal.addEventListener("abort", abort)
  try {
    if (signal.aborted) throw new StreamClosedError()
    await withTimeout(begin(conn, request), 30000, tr("系统日志服务响应超时。"))
    if (signal.aborted) throw new StreamClosedError()
    return await work(new BufferedReader(conn))
  } finally {
    signal.removeEventListener("abort", abort)
    await conn.close().catch(() => undefined)
  }
}

async function begin(conn: ServiceConnection, request: Record<string, string | number>) {
  await conn.plists.send(request)
  // Status is 0x01 + BE32 framed plist. Activity and archive lengths are LE32.
  if ((await conn.read(1))?.[0] !== 1) throw new Error(tr("无法识别系统日志服务的响应。"))
  const reply = await conn.plists.receive(65536)
  if (reply?.Status !== "RequestSuccessful") throw new Error(tr("系统拒绝日志请求（{0}）。", reply?.Error ?? reply?.Status ?? "—"))
}

async function frameSize(reader: BufferedReader, kind: number, limit: number) {
  const header = await reader.readExact(5)
  const length = new DataView(header.buffer, header.byteOffset, 5).getUint32(1, true)
  if (header[0] !== kind || !length || length > limit) throw new Error(tr("系统日志数据帧无效或过大。"))
  return length
}

export async function streamTrace(session: DeviceSession, signal: AbortSignal, onRow: (row: TraceRow) => void, minutes = 0, onReady?: () => void) {
  const until = Date.now()
  const since = until - minutes * 60_000
  // PAYLOAD + NO_SENSITIVE. Ask for buffered activity only for an explicit history request.
  const request = { Request: "StartActivity", Pid: -1, MessageFilter: 0xffff, StreamFlags: 0x84 | (minutes ? 8 : 0) }
  return withTrace(session, signal, request, async reader => {
    onReady?.()
    const decoder = new TextDecoder()
    let invalid = 0, count = 0
    while (!signal.aborted) {
      const bytes = await reader.readExact(await frameSize(reader, 2, 256 * 1024))
      if (signal.aborted) break
      const row = parseTrace(bytes, decoder)
      if (!row) {
        if (++invalid >= 8) throw new Error(tr("无法解析当前系统的日志格式。"))
        continue
      }
      invalid = 0
      if (!minutes || (row.at >= since && row.at <= until)) onRow(row)
      // Yield even if the socket already contains a large burst.
      if (++count % 100 === 0) await delay(0)
    }
  })
}

// The archive is a PAX tar of Apple's log store, not a stream of text records.
// Stream directly to disk, never unpack device-provided paths inside the script.
export async function collectArchive(session: DeviceSession, signal: AbortSignal, minutes: number,
  write: (chunk: Uint8Array) => Promise<void>, progress: (n: number) => void) {
  const request = { Request: "CreateArchive", AgeLimit: minutes * 60, SizeLimit: LIMIT }
  return withTrace(session, signal, request, async reader => {
    let total = 0, zeros = 0, used = 0
    const buffer = new Uint8Array(256 * 1024)
    while (!signal.aborted) {
      let size: number
      try {
        size = await frameSize(reader, 3, LIMIT)
      } catch (error) {
        if (!(error instanceof StreamClosedError) || reader.buffered) throw error
        break
      }
      if (total + size > LIMIT) throw new Error(tr("归档超过 64 MB，请缩短时间范围。"))
      while (size && !signal.aborted) {
        const part = await reader.readExact(Math.min(size, MAX_CHUNK, buffer.length - used))
        let last = part.length
        while (last > 0 && !part[last - 1]) last--
        zeros = last ? part.length - last : zeros + part.length
        buffer.set(part, used)
        used += part.length
        total += part.length
        size -= part.length
        if (used === buffer.length) {
          await write(buffer)
          progress(total)
          used = 0
        }
      }
    }
    if (signal.aborted) throw new StreamClosedError()
    if (total < 1536 || total % 512 || zeros < 1024 || zeros === total) throw new Error(tr("设备没有返回完整的系统日志归档。"))
    if (used) await write(buffer.subarray(0, used))
    return total
  })
}
