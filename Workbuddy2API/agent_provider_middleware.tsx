// Agent Provider 请求中间件：每个请求发出前先确认本机 HTTP 服务可用。
//
// 配置（只能在 Scripting 的 Agent Provider 界面里做）：
//   1. Provider 的 Base URL 指向本机服务，例如 http://127.0.0.1:8787，鉴权选 "无 API Key"。
//   2. 该连接的 "Request Middleware" 里从 "Available Middleware" 把 WorkBuddy2API 加进
//      "Added Middleware"，需要时拖拽排序。
//
// 中间件运行在后台 worker，只有标准 worker API 和 ctx，没有 Scripting 全局。
// worker 与托管服务的实例是两个东西，所以这里可以直接调用本项目 index.tsx 里的服务，
// 不需要额外授权，也不会触发 SCRIPT_SESSION_SELF_CALL。

const SCRIPT_NAME = "WorkBuddy2API"
const CALL_TIMEOUT = 20000
const READY_TTL = 5000

type EnsureReadyReply = {
  ready: boolean
  port: number
  address: string
  running: boolean
  external: boolean
  started: boolean
  detail?: string
}

let readyAt = 0
let readyReply: EnsureReadyReply | null = null
let inflight: Promise<EnsureReadyReply> | null = null

function describe(error: unknown): string {
  const value = error as { code?: unknown; message?: unknown } | null
  const code = value && typeof value.code === "string" ? value.code : ""
  const message = value && typeof value.message === "string" ? value.message : String(error)
  return code ? `${code}：${message}` : message
}

// 一次请求里 title / compaction / chat 会连续经过中间件，短时间内不重复往返。
function cachedReady(): EnsureReadyReply | null {
  return readyReply && Date.now() - readyAt < READY_TTL ? readyReply : null
}

async function ensureReady(context: AgentProviderMiddlewareContext): Promise<EnsureReadyReply> {
  const cached = cachedReady()
  if (cached) return cached
  if (inflight) return inflight
  const action = (async () => {
    let reply: EnsureReadyReply
    try {
      reply = await context.callScriptSession<EnsureReadyReply>(
        SCRIPT_NAME,
        { command: "ensureReady", purpose: context.purpose, operation: context.operation },
        { timeout: CALL_TIMEOUT },
      )
    } catch (error) {
      throw new Error(
        `无法调用 ${SCRIPT_NAME} 的脚本服务（${describe(error)}）。` +
        `请确认已安装 ${SCRIPT_NAME} 项目，并在 Provider 的 Request Middleware 里把它加入 Added Middleware。`,
      )
    }
    if (reply && reply.ready === true) { readyReply = reply; readyAt = Date.now() }
    else { readyReply = null; readyAt = 0 }
    return reply
  })()
  inflight = action
  try { return await action } finally { inflight = null }
}

const middleware: AgentProviderMiddleware = async (_request, context) => {
  const reply = await ensureReady(context)
  if (!reply || reply.ready !== true) {
    const port = reply && reply.port ? reply.port : "未知"
    const detail = reply && reply.detail ? `：${reply.detail}` : ""
    throw new Error(
      `WorkBuddy2API 本机服务未就绪（端口 ${port}）${detail}。` +
      `请打开 WorkBuddy2API 检查 HTTP API 开关、账号与端口设置。`,
    )
  }
  return { kind: "pass" }
}

export default middleware
