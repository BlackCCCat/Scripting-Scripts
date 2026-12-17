import type { DiagnosticTrace } from "./diagnostics"
import type { ChatAttempt, createHttpHost } from "./httpHost"

export type Operations = ReturnType<typeof createHttpHost>["operations"]
export type HttpExecution = "Node.start" | "Script" | "ScriptFallback"
export type HttpRuntime = {
  execution: HttpExecution
  port: number
  runId: string
  call<K extends keyof Operations>(op: K, ...args: Parameters<Operations[K]>): Promise<Awaited<ReturnType<Operations[K]>>>
  post<K extends "trace" | "record" | "release">(op: K, ...args: Parameters<Operations[K]>): void
}

let sequence = 0
export type UpstreamReader = {
  read(): Promise<Uint8Array | null>
  releaseLock(): void
}

// 一次只向宿主拉取一块，客户端写入慢时不会在跨线程通道里积压整个回答。
export async function openStream(host: HttpRuntime, attempt: ChatAttempt,
  body: Uint8Array, signal?: AbortSignal, trace?: DiagnosticTrace | null) {
  const id = ++sequence
  if (signal?.aborted) throw new Error("客户端连接已关闭")
  let released = false
  const releaseLock = () => {
    if (released) return
    released = true
    signal?.removeEventListener("abort", releaseLock)
    host.post("release", id)
  }
  signal?.addEventListener("abort", releaseLock)
  try {
    const result = await host.call("open", id, attempt, trace?.id ?? "", body)
    trace?.mark("upstream.headers", { status: result.status })
    if (result.detail !== undefined) releaseLock()
    const reader: UpstreamReader = { read: () => host.call("read", id), releaseLock }
    return { result, reader }
  } catch (error) {
    releaseLock()
    trace?.fail("upstream.connect", error)
    throw error
  }
}

export async function readAllSseText(reader: UpstreamReader, signal?: AbortSignal, trace?: DiagnosticTrace | null) {
  const decoder = new TextDecoder("utf-8")
  let text = "", size = 0
  try {
    while (true) {
      if (signal?.aborted) throw new Error("客户端连接已关闭")
      const chunk = await reader.read()
      if (chunk === null) break
      size += chunk.length
      if (size > 12 * 1024 * 1024) throw new Error("上游响应超过 12 MB")
      text += decoder.decode(chunk, { stream: true })
    }
    trace?.mark("upstream.body", { bytes: size })
    return text + decoder.decode()
  } catch (error) {
    trace?.fail("upstream.read", error)
    throw error
  } finally { reader.releaseLock() }
}
