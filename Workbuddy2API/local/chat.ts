import { authMessages, classifyAuth, type AuthSignal } from "./auth"
import type { DiagnosticTrace } from "./diagnostics"
import { openStream, readAllSseText, type HttpRuntime, type UpstreamReader } from "./httpRuntime"
import { modelLimit } from "./modelLimit"
import { prepareReasoning } from "./reasoning"
import { bindAccount, boundAccount, clearAccountBindings, chatSession, generatedCacheKey, generatedConversationId, unbindAccount, type ChatSession } from "./chatRouting"
import { timeOrderedId } from "./requestId"

export type ChatRequest = { model: string; messages: unknown[]; stream?: boolean; [key: string]: unknown }
type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } }
type Usage = { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number; credit?: number; prompt_cache_hit_tokens?: number; prompt_cache_miss_tokens?: number; cache_read_input_tokens?: number; cached_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } }
export class ChatUpstreamError extends Error {
  constructor(message: string, readonly detail = message, readonly status = 200, readonly failure?: AuthSignal) { super(message) }
}

// 少数网关以 HTTP 200 发送 JSON 错误。仅解析独立错误体，不匹配回答内的文字。
function checkJsonError(body: string) {
  if (!body.trimStart().startsWith("{")) return
  const failure = classifyAuth(200, body)
  if (failure) throw new ChatUpstreamError("上游授权复核", "", 200, failure)
}

function eventError(event: Record<string, any>) {
  const message = String(event.error?.message || event.error || event.msg || "上游生成失败")
  return new ChatUpstreamError(message, JSON.stringify(event), 200, classifyAuth(200, event))
}

function aggregateSSE(frames: string, requestedModel: string): Record<string, unknown> {
  let id = "", model = requestedModel, created = Math.floor(Date.now() / 1000), content = "", reasoning = ""
  let finishReason = "stop", usage: Usage | undefined, sawChoice = false, sawDone = false, sawFinish = false
  const tools = new Map<number, ToolCall>()
  for (const line of frames.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue
    const payload = line.slice(5).trim()
    if (payload === "[DONE]") { sawDone = true; break }
    let event: any
    try { event = JSON.parse(payload) } catch { throw new ChatUpstreamError("上游事件流格式错误") }
    if (event.error || event.code && event.code !== 0) throw eventError(event)
    if (typeof event.id === "string" && !id) id = event.id
    if (typeof event.model === "string") model = event.model
    if (Number.isFinite(event.created)) created = event.created
    if (event.usage && typeof event.usage === "object") usage = event.usage
    const choice = event.choices?.[0]
    if (!choice) continue
    sawChoice = true
    if (typeof choice.finish_reason === "string" && choice.finish_reason) { finishReason = choice.finish_reason; sawFinish = true }
    const delta = choice.delta || choice.message
    if (!delta) continue
    if (typeof delta.content === "string") content += delta.content
    if (typeof delta.reasoning_content === "string") reasoning += delta.reasoning_content
    for (const part of delta.tool_calls ?? []) {
      const index = Number.isInteger(part.index) ? part.index : 0
      const current = tools.get(index) ?? { id: part.id || `call_${index}`, type: "function", function: { name: "", arguments: "" } }
      if (part.id) current.id = part.id
      if (part.function?.name) current.function.name += part.function.name
      if (part.function?.arguments) current.function.arguments += part.function.arguments
      tools.set(index, current)
    }
  }
  if (!sawChoice || !sawDone && !sawFinish) throw new ChatUpstreamError("上游响应不完整")
  const message: Record<string, unknown> = { role: "assistant", content }
  if (reasoning) message.reasoning_content = reasoning
  if (tools.size) {
    const calls = [...tools.entries()].sort(([a], [b]) => a - b).map(([, call]) => call)
    message.tool_calls = calls
  }
  const result: Record<string, unknown> = {
    id: id || `chatcmpl-${Date.now()}`, object: "chat.completion", created, model,
    choices: [{ index: 0, message, finish_reason: finishReason }],
  }
  if (usage) result.usage = normalizedUsage(usage)
  return result
}

function normalizedUsage(usage: Usage): Usage {
  const { prompt_tokens, completion_tokens } = usage
  if (usage.total_tokens == null && typeof prompt_tokens === "number" && Number.isFinite(prompt_tokens)
    && typeof completion_tokens === "number" && Number.isFinite(completion_tokens))
    return { ...usage, total_tokens: prompt_tokens + completion_tokens }
  return usage
}

function validateChat(request: ChatRequest): string {
  if (typeof request?.model === "string" && request.model.length > 1024) throw new Error("模型名称过长")
  if (!request || typeof request.model !== "string" || !request.model.trim() || !Array.isArray(request.messages) || !request.messages.length)
    throw new Error("需要 model 和非空 messages 数组")
  return request.model.replace(/^(cn|global):/, "")
}

async function requestChat(host: HttpRuntime, uid: string, retry: boolean, request: ChatRequest, bareModel: string, session: ChatSession, signal?: AbortSignal, trace?: DiagnosticTrace | null) {
  const conversationId = session.cacheSource ? generatedConversationId(uid, session.cacheSource) : timeOrderedId()
  const body: Record<string, unknown> = { ...request, model: bareModel, stream: true, stream_options: request.stream_options ?? { include_usage: true } }
  if (body.max_completion_tokens != null && body.max_tokens == null) { body.max_tokens = body.max_completion_tokens; delete body.max_completion_tokens }
  if (!(typeof body.prompt_cache_key === "string" && body.prompt_cache_key.trim()) && session.cacheSource)
    body.prompt_cache_key = await generatedCacheKey(uid, session.cacheSource)
  const outgoing = prepareReasoning(body)
  const requestBody = new TextEncoder().encode(JSON.stringify(outgoing))
  return openStream(host, {
    uid, retryModel: retry ? request.model : "", conversationId,
    thinking: (outgoing.thinking as { type?: string } | undefined)?.type === "enabled",
  }, requestBody, signal, trace)
}

function checkResponse(result: { status: number; detail?: string; failure?: AuthSignal }) {
  const { status, detail, failure } = result
  if (detail !== undefined) throw new ChatUpstreamError(`上游 HTTP ${status}：${detail.slice(0, 220)}`, detail, status, failure)
}

// 非流式和 SSE 使用同一判定。登录复核只影响后续请求，绝不重放当前对话。
async function checkFailure(host: HttpRuntime, error: unknown, uid: string, stamp: number, model: string, trace?: DiagnosticTrace | null) {
  if (error instanceof ChatUpstreamError && error.failure) {
    const { kind, upstreamCode } = error.failure
    const result = await host.call("verifyAuthFailure", uid, stamp, kind)
    if (kind !== "denied" && result.message !== authMessages.changed) clearAccountBindings(uid)
    trace?.mark("credential.verify", { status: error.status, ...result, ...(upstreamCode ? { upstreamCode } : {}) })
    return { failure: new ChatUpstreamError(result.message, "", error.status), retryable: false }
  }
  const retryable = error instanceof ChatUpstreamError && await host.call("retry", uid, model, error.status, error.detail.slice(0, 32768))
  return { failure: error instanceof Error ? error : new Error(String(error)), retryable }
}

function recordSuccess(host: HttpRuntime, uid: string, bareModel: string, startedAt: number, stamp: number, result: Record<string, unknown>, trace?: DiagnosticTrace | null) {
  const usage = result.usage as Usage | undefined
  const hitValues = [usage?.prompt_tokens_details?.cached_tokens, usage?.prompt_cache_hit_tokens, usage?.cache_read_input_tokens, usage?.cached_tokens]
  const hit = hitValues.find(value => typeof value === "number" && value > 0) ?? hitValues.find(value => Number.isFinite(value))
  const miss = usage?.prompt_cache_miss_tokens ?? (hit != null && usage?.prompt_tokens != null ? Math.max(0, usage.prompt_tokens - hit) : undefined)
  if (usage) trace?.mark("upstream.usage", {
    totalTokens: Number.isFinite(usage.total_tokens) ? usage.total_tokens! : 0,
    promptTokens: Number.isFinite(usage.prompt_tokens) ? usage.prompt_tokens! : 0,
    completionTokens: Number.isFinite(usage.completion_tokens) ? usage.completion_tokens! : 0,
    cacheHitTokens: Number.isFinite(hit) ? hit! : 0,
  })
  host.post("record", { at: Date.now(), uid, model: bareModel, ok: true,
    tokens: Number.isFinite(usage?.total_tokens) ? usage!.total_tokens! : 0, durationMs: Date.now() - startedAt,
    ...(Number.isFinite(usage?.credit) ? { creditsSpent: usage!.credit! } : {}),
    ...(Number.isFinite(hit) && Number.isFinite(miss) ? { cacheHitTokens: hit!, cacheMissTokens: miss! } : {}),
  }, stamp)
}

export async function completeChat(host: HttpRuntime, request: ChatRequest, trace?: DiagnosticTrace | null, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const bareModel = validateChat(request)
  const session = await chatSession(request)
  const routeKey = session.routeKey ? `${request.model.startsWith("global:") ? "global" : "cn"}:${session.routeKey}` : ""
  const preferredUid = routeKey ? boundAccount(routeKey) : ""
  const { uids, labels, rotation } = await host.call("route", request.model, preferredUid)
  trace?.mark("route.candidates", { count: uids.length, bound: rotation && !!preferredUid, rotation })
  if (!uids.length) throw new Error("没有可用账号，请检查账号启用状态、额度和模型权限")
  let lastError: Error | null = null
  for (const [index, uid] of uids.entries()) {
    if (signal?.aborted) throw new Error("客户端连接已关闭")
    trace?.mark("route.selected", { ...labels[index], attempt: index + 1 })
    const startedAt = Date.now()
    let stamp = 0
    try {
      const { reader: response, result: headers } = await requestChat(host, uid, index > 0, request, bareModel, session, signal, trace)
      stamp = headers.stamp
      checkResponse(headers)
      const text = await readAllSseText(response, signal, trace)
      checkJsonError(text)
      if (modelLimit(text) && !text.includes("data:")) throw new ChatUpstreamError("上游模型限流", text)
      const result = aggregateSSE(text, bareModel)
      const message = (result.choices as Array<{ message?: { content?: string; reasoning_content?: string } }>)[0]?.message
      trace?.mark("upstream.completed", { reasoningChars: message?.reasoning_content?.length ?? 0, answerChars: message?.content?.length ?? 0 })
      recordSuccess(host, uid, bareModel, startedAt, stamp, result, trace)
      if (routeKey && rotation) bindAccount(routeKey, uid)
      return result
    } catch (error) {
      const { failure, retryable } = await checkFailure(host, error, uid, stamp, bareModel, trace)
      trace?.fail("chat.attempt_failed", failure)
      if (retryable && routeKey) unbindAccount(routeKey, uid)
      trace?.mark("route.failure", { retryable, willRetry: retryable && rotation && index < uids.length - 1 })
      lastError = failure instanceof ChatUpstreamError ? failure : new ChatUpstreamError(failure.message)
      host.post("record", { at: Date.now(), uid, model: bareModel, ok: false, tokens: 0, durationMs: Date.now() - startedAt })
      // shortcut: 已发出的请求不换号重试，除明确的限流或服务端错误；需要跨号重试时先确认上游幂等语义。
      if (!retryable || !rotation) break
    }
  }
  throw lastError ?? new Error("请求失败")
}

async function forwardEvents(reader: UpstreamReader, includeUsage: boolean, onEvents: (events: readonly unknown[]) => Promise<void>, signal: AbortSignal, trace?: DiagnosticTrace | null): Promise<Record<string, unknown>> {
  const decoder = new TextDecoder("utf-8")
  let pending = "", eventData: string[] = [], done = false, bytesRead = 0
  let sawChoice = false, sawFinish = false, usage: Usage | undefined
  let batch: unknown[] = []
  let eventCount = 0, reasoningChars = 0, answerChars = 0, lastProgressAt = Date.now(), lastProgressBytes = 0
  const startedAt = Date.now()
  let lastChunkAt = startedAt, firstReasoningAt = 0, firstAnswerAt = 0, writingClient = false
  let failureStage = "upstream.read"
  const waitingTimer = trace ? setInterval(() => {
    if (done || writingClient) return
    const now = Date.now()
    if (now - lastChunkAt < 10_000) return
    trace.mark("upstream.waiting", { phase: firstAnswerAt ? "回答" : firstReasoningAt ? "思考" : "等待首个事件",
      elapsedMs: now - startedAt, idleMs: now - lastChunkAt, events: eventCount, bytesRead, reasoningChars, answerChars })
  }, 15_000) : null
  const flush = async () => {
    if (!batch.length) return
    writingClient = true
    try { await onEvents(batch); batch = [] }
    catch (error) { failureStage = "downstream.event"; throw error }
    finally { writingClient = false }
  }
  const dispatch = () => {
    if (!eventData.length) return
    const payload = eventData.join("\n").trim()
    eventData = []
    if (payload === "[DONE]") { done = true; return }
    let event: any
    try { event = JSON.parse(payload) } catch { failureStage = "upstream.parse"; throw new ChatUpstreamError("上游事件流格式错误") }
    if (event.error || event.code && event.code !== 0) {
      failureStage = "upstream.event_error"
      throw eventError(event)
    }
    eventCount++
    const delta = event.choices?.[0]?.delta ?? event.choices?.[0]?.message
    if (typeof delta?.reasoning_content === "string" && delta.reasoning_content.length) {
      reasoningChars += delta.reasoning_content.length
      if (!firstReasoningAt) {
        firstReasoningAt = Date.now()
        trace?.mark("upstream.thinking_started", { elapsedMs: Date.now() - startedAt, bytesRead })
      }
    }
    if (typeof delta?.content === "string" && delta.content.length) {
      answerChars += delta.content.length
      if (!firstAnswerAt) {
        firstAnswerAt = Date.now()
        trace?.mark("upstream.answer_started", { elapsedMs: firstAnswerAt - startedAt,
          ...(firstReasoningAt ? { thinkingDurationMs: firstAnswerAt - firstReasoningAt } : {}), reasoningChars, bytesRead })
      }
    }
    if (eventCount === 1) trace?.mark("upstream.first_event", { bytesRead })
    if (Date.now() - lastProgressAt >= 2_000 || bytesRead - lastProgressBytes >= 32 * 1024) {
      trace?.mark("upstream.progress", { phase: firstAnswerAt ? "回答" : firstReasoningAt ? "思考" : "等待生成", elapsedMs: Date.now() - startedAt,
        events: eventCount, bytesRead, reasoningChars, answerChars })
      lastProgressAt = Date.now(); lastProgressBytes = bytesRead
    }
    // 流式请求只需要结算用量和确认完整性，正文、推理和工具参数均已转发。
    if (event.usage && typeof event.usage === "object") usage = event.usage
    const choice = event.choices?.[0]
    if (choice) {
      sawChoice = true
      if (typeof choice.finish_reason === "string" && choice.finish_reason) sawFinish = true
    }
    if (!Array.isArray(event.choices) || !event.choices.length) {
      if (includeUsage && event.usage) batch.push(event)
      return
    }
    if (!includeUsage && event.usage) delete event.usage
    batch.push(event)
  }
  const consume = async (text: string) => {
    pending += text
    if (!eventCount && !eventData.length && pending.trimStart().startsWith("{")) {
      if (pending.length > 32768) throw new ChatUpstreamError("上游响应不完整")
      return
    }
    while (true) {
      const end = pending.indexOf("\n")
      if (end < 0) break
      const line = pending.slice(0, end).replace(/\r$/, "")
      pending = pending.slice(end + 1)
      if (!line) {
        try { dispatch() }
        catch (error) { await flush(); throw error }
        if (done) break
        if (batch.length >= 32) await flush()
      } else if (line.startsWith("data:")) eventData.push(line.slice(5).trimStart())
    }
    if (batch.length) await flush()
  }
  try {
    while (!done) {
      const bytes = await reader.read()
      if (bytes === null) break
      lastChunkAt = Date.now()
      bytesRead += bytes.length
      if (bytesRead > 12 * 1024 * 1024) throw new ChatUpstreamError("上游响应超过 12 MB")
      await consume(decoder.decode(bytes, { stream: true }))
    }
    if (!done) {
      await consume(decoder.decode() + "\n\n")
      checkJsonError(pending)
    }
    trace?.mark(done ? "upstream.done" : "upstream.missing_done", { events: eventCount, bytesRead, reasoningChars, answerChars,
      ...(firstReasoningAt ? { thinkingDurationMs: (firstAnswerAt || Date.now()) - firstReasoningAt } : {}) })
    failureStage = "upstream.aggregate"
    if (!sawChoice || !done && !sawFinish) throw new ChatUpstreamError("上游响应不完整")
    return usage ? { usage: normalizedUsage(usage) } : {}
  } catch (error) {
    trace?.mark("upstream.interrupted", { events: eventCount, bytesRead, reasoningChars, answerChars,
      ...(firstReasoningAt ? { thinkingDurationMs: (firstAnswerAt || Date.now()) - firstReasoningAt } : {}) })
    trace?.fail(signal.aborted ? "client.aborted" : failureStage, error)
    throw error
  } finally {
    if (waitingTimer) clearInterval(waitingTimer)
    try { reader.releaseLock() } catch (error) { trace?.fail("upstream.stream_release", error) }
  }
}

export async function streamChat(host: HttpRuntime, request: ChatRequest, onEvents: (events: readonly unknown[]) => Promise<void>, signal: AbortSignal, trace?: DiagnosticTrace | null): Promise<void> {
  const bareModel = validateChat(request)
  const session = await chatSession(request)
  const routeKey = session.routeKey ? `${request.model.startsWith("global:") ? "global" : "cn"}:${session.routeKey}` : ""
  const preferredUid = routeKey ? boundAccount(routeKey) : ""
  const { uids, labels, rotation } = await host.call("route", request.model, preferredUid)
  trace?.mark("route.candidates", { count: uids.length, bound: rotation && !!preferredUid, rotation })
  if (!uids.length) throw new Error("没有可用账号，请检查账号启用状态、额度和模型权限")
  const includeUsage = (request.stream_options as { include_usage?: boolean } | undefined)?.include_usage === true
  let lastError: Error | null = null
  for (const [index, uid] of uids.entries()) {
    if (signal.aborted) throw new Error("客户端连接已关闭")
    trace?.mark("route.selected", { ...labels[index], attempt: index + 1 })
    const startedAt = Date.now()
    let stamp = 0
    let emitted = false
    try {
      const { reader: response, result: headers } = await requestChat(host, uid, index > 0, request, bareModel, session, signal, trace)
      stamp = headers.stamp
      checkResponse(headers)
      const result = await forwardEvents(response, includeUsage, async events => { await onEvents(events); emitted = true }, signal, trace)
      recordSuccess(host, uid, bareModel, startedAt, stamp, result, trace)
      if (routeKey && rotation) bindAccount(routeKey, uid)
      return
    } catch (error) {
      const { failure, retryable } = await checkFailure(host, error, uid, stamp, bareModel, trace)
      trace?.fail("chat.attempt_failed", failure)
      if (retryable && routeKey) unbindAccount(routeKey, uid)
      trace?.mark("route.failure", { retryable, emitted, aborted: signal.aborted, willRetry: !emitted && !signal.aborted && retryable && rotation && index < uids.length - 1 })
      lastError = failure
      host.post("record", { at: Date.now(), uid, model: bareModel, ok: false, tokens: 0, durationMs: Date.now() - startedAt })
      if (emitted || signal.aborted || !retryable || !rotation) break
    }
  }
  throw lastError ?? new Error("请求失败")
}

