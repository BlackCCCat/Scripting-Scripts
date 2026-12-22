import { fetch, Response } from "scripting"
import type { ProviderQuotaHandler } from "../models/types"
import { tryExtractIdentityFromJWT } from "../utils/theme"
import {
  GOOGLE_OAUTH_CLIENT_ID,
  GOOGLE_OAUTH_CLIENT_SECRET,
} from "../services/provider_auth"
import { QuotaQueryError } from "./_shared/http"
import {
  asObject, extractQuotaWindows, parseProjectInfo,
  type AntigravityProjectInfo, type JsonObject,
} from "./_shared/antigravity_quota"

type UpstreamError = Error & { status?: number }

function upstreamError(message: string, status?: number): UpstreamError {
  const error = new Error(message) as UpstreamError
  error.status = status
  return error
}

// Antigravity Tools v5.0.8：只有 loadCodeAssist 使用 Prod 兜底，配额与推理端点保持一致。
const QUOTA_HOSTS = [
  "https://daily-cloudcode-pa.googleapis.com",
  "https://daily-cloudcode-pa.sandbox.googleapis.com",
]
const PROJECT_HOSTS = [...QUOTA_HOSTS, "https://cloudcode-pa.googleapis.com"]
const DEFAULT_PROJECT_ID = "bamboo-precept-lgxtn"
const CLIENT_USER_AGENT =
  "antigravity/hub/2.42.0 (aidev_client; os_type=darwin; arch=arm64; cl=1047352452)"
const TOKEN_URL = "https://oauth2.googleapis.com/token"

function authHeaders(token: string, consumer: boolean): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "User-Agent": CLIENT_USER_AGENT,
    ...(consumer ? { "X-Aicode-Account-Track": "consumer" } : {}),
  }
}

async function parseResponse(response: Response): Promise<JsonObject> {
  const text = await response.text()
  try {
    const payload = asObject(JSON.parse(text))
    if (payload) return payload
  } catch {
    /* handled below */
  }
  throw upstreamError(
    `Antigravity 响应不是合法 JSON（HTTP ${response.status}）`,
    response.status
  )
}

async function fetchAccountInfo(accessToken: string, consumer: boolean): Promise<AntigravityProjectInfo> {
  let saw401 = false
  for (const host of PROJECT_HOSTS) {
    try {
      const response = await fetch(`${host}/v1internal:loadCodeAssist`, {
        method: "POST",
        headers: authHeaders(accessToken, consumer),
        body: JSON.stringify({ metadata: { ideType: "ANTIGRAVITY" } }),
        timeout: 15,
        debugLabel: "AntigravityAccountInfo",
      })
      if (response.ok) {
        const json = await parseResponse(response)
        return parseProjectInfo(json)
      }
      if (response.status === 401) {
        saw401 = true
      }
    } catch {
      // 网络异常，尝试下一个端点
    }
  }
  if (saw401) {
    throw upstreamError("Antigravity 认证已失效 (401)", 401)
  }
  return { projectId: null, planLabel: null, tierId: null }
}

function subscriptionRequired(payload: JsonObject): boolean {
  const error = asObject(payload.error)
  if (!error) return false
  return error.status === "SUBSCRIPTION_REQUIRED" || error.reason === "SUBSCRIPTION_REQUIRED" ||
    (typeof error.message === "string" && /\bSUBSCRIPTION_REQUIRED\b/.test(error.message)) ||
    (Array.isArray(error.details) && error.details.some(item => asObject(item)?.reason === "SUBSCRIPTION_REQUIRED"))
}

async function postQuota(
  method: "retrieveUserQuotaSummary" | "fetchAvailableModels",
  token: string,
  project: string,
): Promise<JsonObject | null> {
  let consumer = project === "aicode-consumers"
  let denied = false
  let unauthorized = false
  let rateLimited = false
  for (const host of QUOTA_HOSTS) {
    const request = () => fetch(`${host}/v1internal:${method}`, {
      method: "POST",
      headers: authHeaders(token, consumer),
      body: JSON.stringify({ project }),
      timeout: 15,
      debugLabel: "AntigravityQuotaRequest",
    })
    try {
      let response = await request()
      // 仅在摘要明确要求切换订阅通道时重试一次，普通 403 不切换。
      if (!consumer && method === "retrieveUserQuotaSummary" && response.status === 403) {
        denied = true
        if (subscriptionRequired(await parseResponse(response))) {
          consumer = true
          response = await request()
        }
      }
      if (response.ok) return await parseResponse(response)
      if (response.status === 401) unauthorized = true
      if (response.status === 403) denied = true
      if (response.status === 429) rateLimited = true
    } catch {
      // 网络或响应解析失败，继续尝试备用端点。
    }
  }
  if (unauthorized) throw upstreamError("Antigravity 认证已过期 (401)", 401)
  if (rateLimited) throw upstreamError("Antigravity 请求受限，请稍后再试", 429)
  if (denied) throw upstreamError("Antigravity 配额接口未响应有效数据", 403)
  return null
}

async function refreshAntigravityToken(
  refreshToken: string
): Promise<{ accessToken: string; refreshToken?: string } | null> {
  try {
    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        client_id: GOOGLE_OAUTH_CLIENT_ID,
        client_secret: GOOGLE_OAUTH_CLIENT_SECRET,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      }).toString(),
      timeout: 20,
      debugLabel: "AntigravityTokenRefresh",
    })
    if (!response.ok) return null
    const json = (await response.json()) as Record<string, unknown>
    const accessToken =
      typeof json.access_token === "string" ? json.access_token : null
    if (!accessToken) return null
    const newRefresh =
      typeof json.refresh_token === "string" ? json.refresh_token : undefined
    return { accessToken, refreshToken: newRefresh }
  } catch {
    return null
  }
}

export const queryAntigravityQuota: ProviderQuotaHandler = async (
  accountID,
  envelope,
  collectedAt
) => {
  let token = envelope.accessToken.trim()
  const projectId = envelope.metadata.projectId || null
  const cachedPlan = envelope.metadata.planLabel
  const consumer = projectId === "aicode-consumers" || envelope.metadata.tierId?.startsWith("ws-") === true

  const runFetch = async (authToken: string) => {
    const info = await fetchAccountInfo(authToken, consumer)
    const effectivePid = info.projectId || projectId || DEFAULT_PROJECT_ID

    const [summaryRes, modelsRes] = await Promise.all([
      postQuota("retrieveUserQuotaSummary", authToken, effectivePid),
      postQuota("fetchAvailableModels", authToken, effectivePid),
    ])

    if (!modelsRes) {
      // 目录请求失败时无法核实第三方模型权限，保留上次成功的快照。
      throw upstreamError("Antigravity 配额接口未响应有效数据")
    }

    return { projectInfo: info, windows: extractQuotaWindows(summaryRes, modelsRes) }
  }

  let fetchResult: Awaited<ReturnType<typeof runFetch>>
  try {
    fetchResult = await runFetch(token)
  } catch (err) {
    const status = (err as UpstreamError)?.status
    if (status === 401 && envelope.refreshToken) {
      const refreshed = await refreshAntigravityToken(envelope.refreshToken)
      if (refreshed) {
        token = refreshed.accessToken
        envelope.accessToken = refreshed.accessToken
        if (refreshed.refreshToken) {
          envelope.refreshToken = refreshed.refreshToken
        }
        fetchResult = await runFetch(token)
      } else {
        throw new QuotaQueryError(
          "invalidCredential",
          "Google Antigravity 授权已失效，请重新登录"
        )
      }
    } else if (status === 401 || status === 403) {
      throw new QuotaQueryError(
        "invalidCredential",
        "Google Antigravity 授权已失效或该账号无权读取用量"
      )
    } else if (status === 429) {
      throw new QuotaQueryError("rateLimited", "Antigravity 请求受限，请稍后再试")
    } else {
      throw new QuotaQueryError(
        "network",
        err instanceof Error ? err.message : "Antigravity 用量请求失败"
      )
    }
  }

  const { projectInfo, windows } = fetchResult
  if (!windows.length) {
    throw new QuotaQueryError("noQuotaWindows", "Antigravity 配额接口未响应有效数据")
  }

  if (projectInfo.projectId) {
    envelope.metadata.projectId = projectInfo.projectId
  }
  if (projectInfo.planLabel) {
    envelope.metadata.planLabel = projectInfo.planLabel
  }
  if (projectInfo.tierId) {
    envelope.metadata.tierId = projectInfo.tierId
  }

  const accountIdentity =
    envelope.metadata.accountEmail ||
    envelope.metadata.email ||
    tryExtractIdentityFromJWT(token) ||
    projectInfo.projectId ||
    projectId ||
    undefined

  return {
    accountID,
    collectedAt,
    providerPlanName: projectInfo.planLabel || cachedPlan || "Antigravity Starter (Free)",
    accountIdentity,
    sourceCredentialFingerprint: envelope.metadata.sourceCredentialFingerprint,
    windows,
  }
}
