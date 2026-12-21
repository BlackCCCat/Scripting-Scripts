import { isNativeMac } from "./platform"

type CallbackQuery = Record<string, string>

export type MacOAuthCallback = {
  wait: () => Promise<CallbackQuery>
  stop: () => void
}

function queryRecord(request: HttpRequest): CallbackQuery {
  const values: CallbackQuery = {}
  for (const item of request.queryParams) {
    values[item.key] = item.value
  }
  return values
}

function callbackHTML(message: string): string {
  return `<!doctype html><meta charset="utf-8"><title>AI Dashboard</title><style>body{font-family:-apple-system,BlinkMacSystemFont,sans-serif;padding:40px;color:#222}h2{font-weight:600}</style><h2>${message}</h2><p>可以返回 AI Dashboard 窗口继续操作。</p>`
}

/**
 * Keeps OAuth callbacks on localhost while the authorization page is opened in
 * the system browser. The fixed port is required by the providers' redirect URI.
 */
export function startMacOAuthCallback(options: {
  port: number
  path: string
  timeoutMs?: number
}): MacOAuthCallback {
  if (!isNativeMac) throw new Error("仅 macOS 支持系统浏览器 OAuth 回调")

  const server = new HttpServer()
  let settled = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let resolveResult: (query: CallbackQuery) => void = () => {}
  let rejectResult: (error: Error) => void = () => {}
  const result = new Promise<CallbackQuery>((resolve, reject) => {
    resolveResult = resolve
    rejectResult = reject
  })

  server.listenAddressIPv4 = "127.0.0.1"
  server.registerAsyncHandler(options.path, async (request) => {
    if (!settled) {
      settled = true
      if (timer) clearTimeout(timer)
      resolveResult(queryRecord(request))
    }
    return HttpResponse.ok(
      HttpResponseBody.html(callbackHTML("授权已收到"))
    )
  })

  const startError = server.start({ port: options.port, forceIPv4: true })
  if (startError || server.port !== options.port) {
    server.stop()
    throw new Error(
      startError
        ? `无法启动 OAuth 回调服务：${startError}`
        : `OAuth 回调端口 ${options.port} 不可用`
    )
  }

  const timeoutMs = options.timeoutMs ?? 5 * 60 * 1000
  timer = setTimeout(() => {
    if (settled) return
    settled = true
    rejectResult(new Error("等待浏览器授权回调超时，请重试"))
  }, timeoutMs)

  return {
    wait: () => result,
    stop: () => {
      if (timer) clearTimeout(timer)
      timer = null
      if (!settled) {
        settled = true
        rejectResult(new Error("浏览器授权已取消"))
      }
      server.stop()
    },
  }
}
