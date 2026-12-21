import type { ProviderCredentialEnvelope } from "../models/types"
import { buildCredentialEnvelope } from "../utils/credential_store"
import { startMacOAuthCallback } from "../utils/mac_oauth_callback"
import {
  buildAntigravityAuthURL,
  buildCodexWebAuthPlan,
  buildTraeAuthURL,
  CODEX_OAUTH_REDIRECT_URI,
  exchangeAntigravityCode,
  exchangeCodexWebOAuthCode,
  exchangeTraeToken,
  GOOGLE_OAUTH_REDIRECT_URI,
  TRAE_CALLBACK_URL,
} from "./provider_auth"

type SaveCredential = (envelope: ProviderCredentialEnvelope) => void
type Metadata = ProviderCredentialEnvelope["metadata"]

async function openBrowser(url: string) {
  if (!await Safari.openURL(url)) throw new Error("无法打开系统浏览器")
}

async function withBrowserCallback(
  redirect: string,
  url: string,
  complete: (query: Record<string, string>) => Promise<void>,
) {
  const { port, pathname } = new URL(redirect)
  const callback = startMacOAuthCallback({ port: Number(port), path: pathname })
  try {
    // Observe cancellation even if the browser fails to open and stop() rejects the callback.
    const [query] = await Promise.all([callback.wait(), openBrowser(url)])
    await complete(query)
  } finally {
    callback.stop()
  }
}

export function authorizeMacAntigravity(save: SaveCredential, metadata?: Metadata) {
  return withBrowserCallback(GOOGLE_OAUTH_REDIRECT_URI, buildAntigravityAuthURL(), async query => {
    if (query.error) throw new Error(query.error_description || query.error)
    if (!query.code) throw new Error("未收到 Google 授权回调")
    const token = await exchangeAntigravityCode(query.code)
    save({
      provider: "antigravity",
      kind: "oauth",
      accessToken: token.accessToken,
      refreshToken: token.refreshToken,
      expiresAt: new Date(Date.now() + token.expiresIn * 1000).toISOString(),
      metadata: { ...metadata, accountEmail: token.email },
    })
  })
}

export function authorizeMacTrae(region: string, save: SaveCredential, metadata?: Metadata) {
  const plan = buildTraeAuthURL(region)
  return withBrowserCallback(TRAE_CALLBACK_URL, plan.url, async query => {
    let refreshToken = query.refreshToken
    let uid = ""
    if (!refreshToken) {
      try { refreshToken = JSON.parse(query.userJwt || "{}").RefreshToken } catch {}
    }
    try { uid = String(JSON.parse(query.userInfo || "{}").UserID || "") } catch {}
    if (!refreshToken) throw new Error("未收到 TRAE 授权回调")
    const token = await exchangeTraeToken(refreshToken, region, uid, plan.deviceId)
    save({
      provider: "trae",
      kind: "oauth",
      accessToken: token.accessToken,
      refreshToken: token.refreshToken,
      expiresAt: token.expiresAt,
      metadata: { ...metadata, region, machineId: plan.machineId, deviceId: plan.deviceId, uid },
    })
  })
}

export function authorizeMacCodex(save: SaveCredential, metadata?: Metadata) {
  const plan = buildCodexWebAuthPlan()
  return withBrowserCallback(CODEX_OAUTH_REDIRECT_URI, plan.url, async query => {
    if (query.state !== plan.state) throw new Error("OpenAI 授权状态不匹配，请重新登录")
    if (query.error || !query.code) {
      throw new Error(query.error_description || query.error || "未收到 OpenAI 授权回调")
    }
    const token = await exchangeCodexWebOAuthCode(query.code, plan.codeVerifier)
    const extraMetadata = { ...metadata }
    if (token.email) {
      extraMetadata.accountEmail = token.email
      extraMetadata.email = token.email
    }
    if (token.planType) extraMetadata.planType = token.planType
    save(buildCredentialEnvelope({
      provider: "codex",
      rawInput: token.accessToken,
      refreshToken: token.refreshToken,
      expiresAt: new Date(Date.now() + token.expiresIn * 1000).toISOString(),
      accountID: token.accountID,
      extraMetadata,
    }))
  })
}
