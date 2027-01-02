import { isAuthMessage } from "./auth"
import type { HttpRuntime } from "./httpRuntime"
import type { HttpReply, HttpInput } from "./rawHttp"
import { ChatUpstreamError, completeChat, streamChat, type ChatRequest } from "./chat"

const errorBody = (status: number, message: string) => ({ error: { message, type: status >= 500 ? "api_error" : "invalid_request_error" } })

export async function handleApi(host: HttpRuntime, request: HttpInput, reply: HttpReply): Promise<void> {
  const trace = reply.trace
  if (request.path === "/healthz") {
    if (request.method !== "GET") return reply.json(405, errorBody(405, "仅支持 GET"))
    trace?.mark("health.check")
    return reply.json(200, { ok: true, service: "WorkBuddy2API", execution: host.execution, port: host.port, runId: host.runId })
  }
  if (request.path === "/v1/models") {
    if (request.method !== "GET") return reply.json(405, errorBody(405, "仅支持 GET"))
    try {
      trace?.mark("models.lookup")
      const data = await host.call("models", trace?.id ?? "")
      trace?.mark("models.ready", { count: data.length })
      return reply.json(200, { object: "list", data })
    } catch (error) { trace?.fail("models.error", error); return reply.json(502, errorBody(502, error instanceof Error ? error.message : String(error))) }
  }
  if (request.path !== "/v1/chat/completions") return reply.json(404, errorBody(404, "路径不存在"))
  if (request.method !== "POST") return reply.json(405, errorBody(405, "仅支持 POST"))
  let payload: ChatRequest
  try { payload = JSON.parse(request.body) as ChatRequest }
  catch (error) { trace?.fail("chat.invalid_json", error); return reply.json(400, errorBody(400, "请求体不是有效 JSON")) }
  trace?.setChat(typeof payload?.model === "string" ? payload.model : "", payload?.stream === true)
  try {
    if (payload.stream === true) {
      await reply.startEvents()
      let heartbeatCount = 0
      const heartbeat = setInterval(() => {
        if (!reply.signal.aborted) void reply.comment()
          .then(() => trace?.mark("downstream.heartbeat", { count: ++heartbeatCount }))
          .catch(error => { if (!(error instanceof Error) || error.message !== "事件流已结束") trace?.fail("downstream.heartbeat", error) })
      }, 15_000)
      try { await streamChat(host, payload, events => reply.events(events), reply.signal, trace) }
      finally { clearInterval(heartbeat) }
      await reply.endEvents()
    } else await reply.json(200, await completeChat(host, payload, trace, reply.signal))
  } catch (error) {
    trace?.fail("gateway.error", error)
    if (reply.signal.aborted) return
    const message = error instanceof Error ? error.message : String(error)
    if (reply.headersSent) {
      await reply.event(errorBody(502, message))
      await reply.endEvents("error")
    } else {
      const status = error instanceof ChatUpstreamError ? 502 : message.includes("没有可用账号") || isAuthMessage(message) ? 503 : 400
      await reply.json(status, errorBody(status, message))
    }
  }
}
