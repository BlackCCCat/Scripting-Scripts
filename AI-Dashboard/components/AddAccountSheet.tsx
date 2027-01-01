import { WidgetParameterField } from "./WidgetParameterField"
import { widgetParameterError } from "../utils/widget_parameter"
import { getDashboardLanguage, localize } from "../utils/localization"
import {
  Button,
  Capsule,
  DisclosureGroup,
  Divider,
  EmptyView,
  Form,
  FlowLayout,
  HStack,
  Image,
  LabeledContent,
  List,
  NavigationStack,
  Picker,
  ScrollView,
  Section,
  SecureField,
  Spacer,
  Text,
  TextField,
  useEffect,
  useMemo,
  useRef,
  useState,
  VStack,
} from "scripting"
import {
  buildAntigravityAuthURL,
  buildCodexWebAuthPlan,
  buildTraeAuthURL,
  exchangeAntigravityCode,
  exchangeCodexWebOAuthCode,
  exchangeTraeToken,
  extractWebSessionFromController,
} from "../services/provider_auth"
import {
  ProviderCredentialEnvelope,
  ProviderId,
  ProviderMeta,
  ProviderRouteCategory,
  SubscriptionAccount,
} from "../models/types"
import {
  buildCredentialEnvelope,
  generateAccountKeychainKey,
  loadStoredAccounts,
  saveEnvelopeToKeychain,
} from "../utils/credential_store"
import {
  getProviderMeta,
  groupProvidersAlphabetically,
  searchProviders,
} from "../utils/providers_catalog"
import {
  adaptiveProminentButtonStyle,
  adaptiveSecondaryButtonStyle,
  loginMethodBadgeText,
  routeCategoryTitle,
} from "../utils/theme"
import { glassCardSurface } from "./GlassCardSurface"
import { providerCardFill } from "./ProviderCardBackground"
import { ProviderIconView } from "./ProviderIconView"
import { DeviceCodeLoginSheet } from "./DeviceCodeLoginSheet"
import { ProviderWidgetPreviewSection, ProviderWidgetStyleSection, useProviderWidgetStyleDraft } from "./ProviderWidgetStyleSection"
import type { WidgetStyleSelection } from "../utils/widget_progress_style"
import { validateMuseAccount } from "../providers/muse"
import { isNativeMac } from "../utils/platform"
import { MacAddAccountView } from "./MacAddAccountView"
import { MacPageContent } from "./MacPageLayout"
import { presentLoginWebView } from "./MacWebViewLoginPage"
import { authorizeMacAntigravity, authorizeMacCodex, authorizeMacTrae } from "../services/mac_oauth"

export function AddAccountSheet(props: {
  initialProviderId?: ProviderId
  defaultSynchronizable: boolean
  startWithPicker?: boolean
  embedded?: boolean
  isPushed?: boolean
  zoomNamespace?: any
  navigationTransition?: { type: "zoom"; sourceID: string | number; namespace: any }
  onCancel: () => void
  onAccountCreated: (
    account: SubscriptionAccount,
    envelope: ProviderCredentialEnvelope,
    widgetStyle?: WidgetStyleSelection,
  ) => void
}) {
  const {
    initialProviderId,
    defaultSynchronizable,
    startWithPicker = false,
    onCancel,
    onAccountCreated,
  } = props

  const [isPickingProvider, setIsPickingProvider] =
    useState<boolean>(startWithPicker)
  const [selectedProviderId, setSelectedProviderId] =
    useState<ProviderId>(initialProviderId ?? "deepSeek")
  const widgetStyle = useProviderWidgetStyleDraft(selectedProviderId)
  const [hasUserSelectedProvider, setHasUserSelectedProvider] =
    useState<boolean>(Boolean(initialProviderId && !startWithPicker))
  const meta = useMemo(
    () => getProviderMeta(selectedProviderId),
    [selectedProviderId]
  )

  const [displayName, setDisplayName] = useState<string>("")
  const [widgetParameter, setWidgetParameter] = useState("")
  const [serverAddress, setServerAddress] = useState<string>("")
  const [selectedRegion, setSelectedRegion] = useState<string>(
    meta.regions?.[0]?.id ?? "cn"
  )
  const [rawCredential, setRawCredential] = useState<string>("")
  const [showPlainCredential, setShowPlainCredential] = useState<boolean>(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [isPresentingBuiltInBrowser, setIsPresentingBuiltInBrowser] =
    useState<boolean>(false)
  const [isValidatingMuse, setIsValidatingMuse] = useState(false)
  const disposed = useRef(false)
  useEffect(() => () => { disposed.current = true }, [])

  // 子 Sheet 控制：设备码登录
  const [isDeviceLoginPresented, setIsDeviceLoginPresented] =
    useState<boolean>(false)
  const isEmbeddedPickerFlow = Boolean(props.embedded && startWithPicker)

  useEffect(() => {
    if (initialProviderId) {
      setSelectedProviderId(initialProviderId)
      setHasUserSelectedProvider(true)
      const nextMeta = getProviderMeta(initialProviderId)
      if (nextMeta.regions && nextMeta.regions.length > 0) {
        setSelectedRegion(nextMeta.regions[0].id)
      }
    }
    setDisplayName("")
    setWidgetParameter("")
    setServerAddress("")
    setRawCredential("")
    setErrorMessage(null)
  }, [initialProviderId])

  useEffect(() => {
    setIsPickingProvider(startWithPicker)
  }, [startWithPicker])

  const isWorkBuddyGlobal =
    selectedProviderId === "workBuddy" && selectedRegion === "global"
  const defaultDisplayName = isWorkBuddyGlobal
    ? "Workbuddy AI"
    : meta.displayName

  const handlePasteClipboard = async () => {
    const text = await Pasteboard.getString()
    if (text && text.trim()) {
      setRawCredential(text.trim())
      HapticFeedback.lightImpact()
    }
  }

  const handleImportFromKeychain = async () => {
    try {
      const picked = await Keychain.pick({
        title: localize("从钥匙串导入"),
        prompt: localize(`选择已保存在钥匙串中的 ${meta.displayName} 凭据或 API 密钥`),
      })
      if (!picked || !picked.trim()) return
      const trimmed = picked.trim()

      try {
        const parsed = JSON.parse(trimmed) as Partial<ProviderCredentialEnvelope>
        if (
          parsed &&
          typeof parsed.accessToken === "string" &&
          parsed.accessToken.trim()
        ) {
          if (parsed.provider !== selectedProviderId) {
            throw new Error(`所选凭据不属于 ${meta.displayName}，请重新选择`)
          }
          // 保留 OAuth refreshToken、有效期与账号标识，供保存时完整复用。
          setRawCredential(trimmed)
          if (parsed.metadata?.serverAddress && meta.requiresGatewayAddress) {
            setServerAddress(parsed.metadata.serverAddress)
          }
          if (parsed.metadata?.region && meta.requiresRegion) {
            setSelectedRegion(parsed.metadata.region)
          }
          if (parsed.metadata?.displayName && !displayName.trim()) {
            setDisplayName(parsed.metadata.displayName)
          }
          HapticFeedback.notificationSuccess()
          setErrorMessage(null)
          return
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith("所选凭据不属于")) {
          throw err
        }
        // 非 JSON 格式，直接按原生 API Key / Token 填入
      }

      setRawCredential(trimmed)
      HapticFeedback.notificationSuccess()
      setErrorMessage(null)
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "从钥匙串导入失败")
      HapticFeedback.notificationError()
    }
  }

  const finalizeAccountWithEnvelope = (
    envelope: ProviderCredentialEnvelope,
    name = displayName,
    region = selectedRegion,
  ) => {
    const accountId = UUID.string()
    const effectiveRegion = meta.requiresRegion
      ? region
      : envelope.metadata.region
    const isWbGlobal =
      selectedProviderId === "workBuddy" && effectiveRegion === "global"
    const fallbackName = isWbGlobal ? "Workbuddy AI" : defaultDisplayName
    const finalName =
      name.trim() ||
      (envelope.metadata.displayName
        ? `${fallbackName} (${envelope.metadata.displayName})`
        : fallbackName)

    const existingAccounts = loadStoredAccounts()
    const parameterError = widgetParameterError(widgetParameter, existingAccounts)
    if (parameterError) {
      setErrorMessage(parameterError)
      HapticFeedback.notificationError()
      return
    }
    const keychainKey = generateAccountKeychainKey({
      provider: selectedProviderId,
      accountId,
      displayName: finalName,
      envelope,
      existingAccounts,
    })

    const saved = saveEnvelopeToKeychain(keychainKey, envelope, defaultSynchronizable)
    if (!saved || Keychain.get(keychainKey, { synchronizable: defaultSynchronizable }) !== JSON.stringify(envelope)) {
      setErrorMessage("写入系统钥匙串 (Keychain) 后无法回读，请检查权限")
      HapticFeedback.notificationError()
      return
    }
    const newAccount: SubscriptionAccount = {
      id: accountId,
      provider: selectedProviderId,
      displayName: finalName,
      credentialKeychainKey: keychainKey,
      widgetParameter: widgetParameter.trim() || undefined,
      createdAt: new Date().toISOString(),
      isEnabled: true,
      preferssynchronizableKeychain: defaultSynchronizable,
      serverAddress: envelope.metadata.serverAddress,
      region: effectiveRegion,
    }
    try {
      onAccountCreated(newAccount, envelope, widgetStyle.change)
      HapticFeedback.notificationSuccess()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "账号信息保存失败，原登录凭据已保留")
      HapticFeedback.notificationError()
    }
  }

  const saveCredential = async (rawInput: string, name: string, region: string) => {
    if (isValidatingMuse) return
    try {
      setErrorMessage(null)
      const envelope = buildCredentialEnvelope({
        provider: selectedProviderId,
        rawInput,
        serverAddress: meta.requiresGatewayAddress ? serverAddress : undefined,
        region: meta.requiresRegion ? region : undefined,
      })
      if (selectedProviderId === "muse") {
        setIsValidatingMuse(true)
        await validateMuseAccount(envelope)
        if (disposed.current) return
      }
      finalizeAccountWithEnvelope(envelope, name, region)
    } catch (err) {
      if (disposed.current) return
      setErrorMessage(
        err instanceof Error ? err.message : "凭证校验未通过，请检查输入格式"
      )
      HapticFeedback.notificationError()
    } finally {
      if (!disposed.current && selectedProviderId === "muse") setIsValidatingMuse(false)
    }
  }

  const handleSaveManual = () => saveCredential(rawCredential, displayName, selectedRegion)

  const importMacCredential = async (
    value: string,
    metadata?: ProviderCredentialEnvelope["metadata"],
  ) => {
    const name = displayName.trim() || metadata?.displayName || ""
    const region = meta.requiresRegion ? metadata?.region || selectedRegion : selectedRegion
    setErrorMessage(null)
    setShowPlainCredential(false)
    setRawCredential(value)
    setDisplayName(name)
    setSelectedRegion(region)
    // Let the user verify the destination before sending a credential to a custom gateway.
    if (meta.requiresGatewayAddress) {
      if (!serverAddress.trim() && metadata?.serverAddress) setServerAddress(metadata.serverAddress)
      return
    }
    // The picker has already confirmed the import. Do not read the previous render's draft.
    await saveCredential(value, name, region)
  }

  /**
   * 调用内置浏览器完成登录并在关闭窗口时自动提取 Auth Cookie
   */
  const handleBuiltInBrowserWebLogin = async () => {
    if (isPresentingBuiltInBrowser || !meta.webSessionProfile) return
    setIsPresentingBuiltInBrowser(true)
    setErrorMessage(null)
    const controller = new WebViewController({ ephemeral: true })
    try {
      await controller.loadURL(meta.webSessionProfile.loginURL)
      await presentLoginWebView(controller, localize(`登录 ${meta.displayName}`), meta.webSessionProfile.loginURL)
      const envelope = await extractWebSessionFromController(
        selectedProviderId,
        controller
      )
      if (selectedProviderId === "muse") {
        await validateMuseAccount(envelope, controller)
      }
      finalizeAccountWithEnvelope(envelope)
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "未检测到有效登录状态，请确认已在页面内完成登录"
      )
      HapticFeedback.notificationError()
    } finally {
      controller.dispose()
      setIsPresentingBuiltInBrowser(false)
    }
  }

  /**
   * Antigravity 的 Google OAuth 网页授权
   */
  const handleGoogleOAuthWebLogin = async () => {
    if (isPresentingBuiltInBrowser) return
    setIsPresentingBuiltInBrowser(true)
    setErrorMessage(null)
    if (isNativeMac) {
      try {
        await authorizeMacAntigravity(finalizeAccountWithEnvelope)
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "Google 授权登录未完成，请重试")
        HapticFeedback.notificationError()
      } finally {
        setIsPresentingBuiltInBrowser(false)
      }
      return
    }
    const controller = new WebViewController({ ephemeral: false })
    let capturedCode: string | null = null
    controller.shouldAllowRequest = async (req) => {
      if (
        req.url.startsWith("http://localhost:51121/oauth-callback") ||
        req.url.startsWith("http://127.0.0.1:51121/oauth-callback")
      ) {
        try {
          const u = new URL(req.url)
          const code = u.searchParams.get("code")
          if (code) {
            capturedCode = code
          }
        } catch {}
        controller.dismiss()
        return false
      }
      return true
    }

    try {
      const authUrl = buildAntigravityAuthURL()
      await controller.loadURL(authUrl)
      await presentLoginWebView(controller, localize("Google 授权登录"), authUrl)
      if (capturedCode) {
        const tokenResult = await exchangeAntigravityCode(capturedCode)
        const envelope: ProviderCredentialEnvelope = {
          provider: selectedProviderId,
          kind: "oauth",
          accessToken: tokenResult.accessToken,
          refreshToken: tokenResult.refreshToken,
          expiresAt: new Date(
            Date.now() + tokenResult.expiresIn * 1000
          ).toISOString(),
          metadata: {
            accountEmail: tokenResult.email,
          },
        }
        finalizeAccountWithEnvelope(envelope)
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Google 授权登录未完成，请重试"
      )
      HapticFeedback.notificationError()
    } finally {
      controller.dispose()
      setIsPresentingBuiltInBrowser(false)
    }
  }

  /**
   * TRAE 网页 OAuth 授权（适用于 TRAE 中国站 / 国际站）
   */
  const handleTraeWebLogin = async () => {
    if (isPresentingBuiltInBrowser) return
    setIsPresentingBuiltInBrowser(true)
    setErrorMessage(null)
    if (isNativeMac) {
      try {
        await authorizeMacTrae(selectedRegion, finalizeAccountWithEnvelope)
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "Trae 授权登录未完成，请重试")
        HapticFeedback.notificationError()
      } finally {
        setIsPresentingBuiltInBrowser(false)
      }
      return
    }
    const controller = new WebViewController({ ephemeral: false })
    let capturedRefreshToken: string | null = null
    let capturedUid = ""
    controller.shouldAllowRequest = async (req) => {
      if (
        req.url.startsWith("http://127.0.0.1:18080/authorize") ||
        req.url.startsWith("http://localhost:18080/authorize")
      ) {
        try {
          const u = new URL(req.url)
          const rt = u.searchParams.get("refreshToken")
          let jwtRt = ""
          try {
            const userJwt = JSON.parse(u.searchParams.get("userJwt") || "{}")
            jwtRt = userJwt.RefreshToken || ""
          } catch {}
          try {
            const userInfo = JSON.parse(u.searchParams.get("userInfo") || "{}")
            capturedUid = String(userInfo.UserID || "")
          } catch {}
          capturedRefreshToken = rt || jwtRt
        } catch {}
        controller.dismiss()
        return false
      }
      return true
    }

    const authPlan = buildTraeAuthURL(selectedRegion)
    try {
      await controller.loadURL(authPlan.url)
      await presentLoginWebView(controller, localize(`登录 TRAE (${selectedRegion === "global" ? "国际站" : "中国站"})`), authPlan.url)
      if (capturedRefreshToken) {
        const exchanged = await exchangeTraeToken(
          capturedRefreshToken,
          selectedRegion,
          capturedUid,
          authPlan.deviceId
        )
        const envelope: ProviderCredentialEnvelope = {
          provider: "trae",
          kind: "oauth",
          accessToken: exchanged.accessToken,
          refreshToken: exchanged.refreshToken,
          expiresAt: exchanged.expiresAt,
          metadata: {
            region: selectedRegion,
            machineId: authPlan.machineId,
            deviceId: authPlan.deviceId,
            uid: capturedUid,
          },
        }
        finalizeAccountWithEnvelope(envelope)
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Trae 授权登录未完成，请重试"
      )
      HapticFeedback.notificationError()
    } finally {
      controller.dispose()
      setIsPresentingBuiltInBrowser(false)
    }
  }

  /**
   * OpenAI Codex 官方网页 OAuth 授权 (PKCE Flow)
   */
  const handleCodexWebLogin = async () => {
    if (isPresentingBuiltInBrowser) return
    setIsPresentingBuiltInBrowser(true)
    setErrorMessage(null)
    if (isNativeMac) {
      try {
        await authorizeMacCodex(finalizeAccountWithEnvelope)
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "OpenAI 授权登录未完成，请重试")
        HapticFeedback.notificationError()
      } finally {
        setIsPresentingBuiltInBrowser(false)
      }
      return
    }
    const controller = new WebViewController({ ephemeral: false })
    let capturedCode: string | null = null
    const authPlan = buildCodexWebAuthPlan()
    let callbackError: string | null = null
    controller.onNavigationAction = (action) => {
      const url = action.url
      if (
        !url ||
        (!url.startsWith("http://localhost:1455/auth/callback") &&
          !url.startsWith("http://127.0.0.1:1455/auth/callback"))
      ) {
        return "allow"
      }
      try {
        const callback = new URL(url)
        if (callback.searchParams.get("state") !== authPlan.state) {
          callbackError = "OpenAI 授权状态不匹配，请重新登录"
        } else {
          capturedCode = callback.searchParams.get("code")
          callbackError = callback.searchParams.get("error_description") ||
            callback.searchParams.get("error")
        }
      } catch {
        callbackError = "OpenAI 授权回调地址无效，请重新登录"
      }
      controller.dismiss()
      return "cancel"
    }
    try {
      await controller.loadURL(authPlan.url)
      await presentLoginWebView(controller, localize("OpenAI 授权登录"), authPlan.url)
      if (callbackError) throw new Error(callbackError)
      if (!capturedCode) {
        throw new Error("未收到 OpenAI 授权回调，账号未添加。请完成网页授权后再关闭窗口，或使用设备码登录")
      }
      const tokenResult = await exchangeCodexWebOAuthCode(
        capturedCode,
        authPlan.codeVerifier
      )
      const extraMetadata: Record<string, string> = {}
      if (tokenResult.email) {
        extraMetadata.accountEmail = tokenResult.email
        extraMetadata.email = tokenResult.email
      }
      if (tokenResult.planType) {
        extraMetadata.planType = tokenResult.planType
      }
      const envelope = buildCredentialEnvelope({
        provider: "codex",
        rawInput: tokenResult.accessToken,
        refreshToken: tokenResult.refreshToken,
        expiresAt: new Date(
          Date.now() + tokenResult.expiresIn * 1000
        ).toISOString(),
        accountID: tokenResult.accountID,
        extraMetadata,
      })
      finalizeAccountWithEnvelope(envelope)
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "OpenAI 授权登录未完成，请重试"
      )
      HapticFeedback.notificationError()
    } finally {
      controller.dispose()
      setIsPresentingBuiltInBrowser(false)
    }
  }

  const isGoogleOAuth = selectedProviderId === "antigravity"
  const isTraeAuth = selectedProviderId === "trae"
  const isCodexAuth = selectedProviderId === "codex"
  const supportsDeviceOrPollFlow =
    meta.loginMethod === "deviceCode" ||
    meta.id === "codex" ||
    meta.id === "cursor" ||
    meta.id === "grokBot" ||
    meta.id === "workBuddy" ||
    meta.id === "qoder" ||
    meta.id === "zhipu"

  const isTrueDeviceCode =
    selectedProviderId === "copilot" || selectedProviderId === "kimiCode"

  const supportsWebViewFlow = Boolean(meta.webSessionProfile)
  if (isEmbeddedPickerFlow || isPickingProvider) {
    return (
      <ProviderPickerSheet
        selectedId={isEmbeddedPickerFlow || hasUserSelectedProvider ? selectedProviderId : null}
        defaultSynchronizable={defaultSynchronizable}
        embedded={props.embedded}
        zoomNamespace={props.zoomNamespace}
        navigationTransition={props.navigationTransition}
        onAccountCreated={onAccountCreated}
        onClose={onCancel}
      />
    )
  }

  if (isNativeMac) {
    return (
      <MacAddAccountView
        meta={meta}
        defaultDisplayName={defaultDisplayName}
        displayName={displayName}
        setDisplayName={setDisplayName}
        widgetParameter={widgetParameter}
        setWidgetParameter={setWidgetParameter}
        serverAddress={serverAddress}
        setServerAddress={setServerAddress}
        selectedRegion={selectedRegion}
        setSelectedRegion={setSelectedRegion}
        rawCredential={rawCredential}
        setRawCredential={setRawCredential}
        showPlainCredential={showPlainCredential}
        setShowPlainCredential={setShowPlainCredential}
        errorMessage={errorMessage}
        isPresentingBuiltInBrowser={isPresentingBuiltInBrowser}
        isValidatingMuse={isValidatingMuse}
        isGoogleOAuth={isGoogleOAuth}
        isTraeAuth={isTraeAuth}
        isCodexAuth={isCodexAuth}
        supportsDeviceOrPollFlow={supportsDeviceOrPollFlow}
        isTrueDeviceCode={isTrueDeviceCode}
        supportsWebViewFlow={supportsWebViewFlow}
        widgetStyle={widgetStyle}
        isDeviceLoginPresented={isDeviceLoginPresented}
        setIsDeviceLoginPresented={setIsDeviceLoginPresented}
        onCancel={onCancel}
        onSaveManual={handleSaveManual}
        onPasteClipboard={handlePasteClipboard}
        onImportFromKeychain={importMacCredential}
        onBuiltInBrowserLogin={handleBuiltInBrowserWebLogin}
        onGoogleOAuthLogin={handleGoogleOAuthWebLogin}
        onTraeLogin={handleTraeWebLogin}
        onCodexLogin={handleCodexWebLogin}
        onDeviceCompleted={finalizeAccountWithEnvelope}
        embedded={props.embedded}
      />
    )
  }

  const isEnglish = getDashboardLanguage() === "en"
  const hasAnyOnlineFlow =
    isGoogleOAuth ||
    isTraeAuth ||
    isCodexAuth ||
    supportsDeviceOrPollFlow ||
    supportsWebViewFlow

  const formContent = (
    <Form
      tint="systemIndigo"
      navigationTitle={localize("添加 AI 供应商")}
      navigationBarTitleDisplayMode="inline"
      navigationTransition={props.navigationTransition}
      toolbar={{
        cancellationAction: (props.embedded || props.isPushed) ? undefined : (
          <Button
            title={localize(startWithPicker ? "选择供应商" : "取消")}
            systemImage={startWithPicker ? "chevron.left" : undefined}
            action={
              startWithPicker
                ? () => {
                    setIsPickingProvider(true)
                    setHasUserSelectedProvider(false)
                  }
                : onCancel
            }
          />
        ),
        confirmationAction: (
          <Button
            title={localize(isValidatingMuse ? "验证 Muse 账号中…" : "保存")}
            disabled={!rawCredential.trim() || isValidatingMuse}
            action={handleSaveManual}
          />
        ),
      }}
      navigationDestination={
        props.embedded
          ? {
              isPresented: isDeviceLoginPresented,
              onChanged: setIsDeviceLoginPresented,
              content: (
                <DeviceCodeLoginSheet
                  provider={selectedProviderId}
                  region={selectedRegion}
                  embedded={true}
                  navigationTransition={
                    props.zoomNamespace
                      ? {
                          type: "zoom",
                          sourceID: "add-account-device-oauth",
                          namespace: props.zoomNamespace,
                        }
                      : undefined
                  }
                  onCancel={() => setIsDeviceLoginPresented(false)}
                  onCompleted={(envelope) => {
                    setIsDeviceLoginPresented(false)
                    finalizeAccountWithEnvelope(envelope)
                  }}
                />
              ),
            }
          : undefined
      }
      sheet={
        props.embedded
          ? undefined
          : {
              isPresented: isDeviceLoginPresented,
              onChanged: setIsDeviceLoginPresented,
              content: (
                <DeviceCodeLoginSheet
                  provider={selectedProviderId}
                  region={selectedRegion}
                  onCancel={() => setIsDeviceLoginPresented(false)}
                  onCompleted={(envelope) => {
                    setIsDeviceLoginPresented(false)
                    finalizeAccountWithEnvelope(envelope)
                  }}
                />
              ),
            }
      }
    >
        <Section header={<Text>{localize("服务提供商")}</Text>}>
          <VStack
            alignment="leading"
            spacing={0}
            listRowInsets={0}
            listRowSeparator="hidden"
            listRowBackground={<EmptyView />}
            padding={{ top: 12, horizontal: 14, bottom: 2 }}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
            {...glassCardSurface(providerCardFill(selectedProviderId), 16)}
          >
            <HStack alignment="center" spacing={10} padding={{ bottom: 10 }}>
              <ProviderIconView provider={selectedProviderId} size={46} />
              <VStack
                alignment="leading"
                spacing={3}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
              >
                <Text font="title3" fontWeight="semibold" foregroundStyle="label" fixedSize={{ horizontal: false, vertical: true }}>
                  {localize(meta.displayName)}
                </Text>
                <Text
                  font="caption"
                  foregroundStyle="secondaryLabel"
                  fixedSize={{ horizontal: false, vertical: true }}
                >
                  {`${localize(routeCategoryTitle(meta.routeCategory))} · ${localize(loginMethodBadgeText(meta.loginMethod))}`}
                </Text>
              </VStack>
              {!props.embedded ? (
                <Button
                  buttonStyle="plain"
                  action={() => setIsPickingProvider(true)}
                >
                  <HStack spacing={4} frame={{ minHeight: 44 }} contentShape="rect">
                    <Text font="subheadline" foregroundStyle="secondaryLabel" fixedSize={{ horizontal: true, vertical: false }}>
                      {localize("更换")}</Text>
                    <Image systemName="chevron.right" foregroundStyle="tertiaryLabel" />
                  </HStack>
                </Button>
              ) : null}
            </HStack>
            <Divider />
            <TextField
              title={localize("备注名称")}
              value={displayName}
              prompt={localize(`默认：${defaultDisplayName}`)}
              onChanged={setDisplayName}
              frame={{ maxWidth: "infinity", minHeight: 44, alignment: "leading" }}
            />
            <Divider />
            <WidgetParameterField value={widgetParameter} onChanged={setWidgetParameter} />
          </VStack>
        </Section>

        {meta.requiresGatewayAddress ? (
          <Section
            header={<Text>{localize("网关地址")}</Text>}
            footer={
              <Text>
                {localize("远程网关要求 HTTPS 协议（仅 localhost / 127.0.0.1 允许 HTTP）")}</Text>
            }
          >
            <TextField
              title={localize("服务器地址")}
              value={serverAddress}
              prompt={`https://api.example.com:${meta.gatewayDefaultPort ?? "3000"}`}
              keyboardType="URL"
              textInputAutocapitalization="never"
              autocorrectionDisabled={true}
              onChanged={setServerAddress}
            />
          </Section>
        ) : null}

        {meta.requiresRegion && meta.regions ? (
          <Section header={<Text>{localize("服务地域")}</Text>}>
            <Picker
              title={localize("接入地域")}
              value={selectedRegion}
              onChanged={setSelectedRegion}
            >
              {meta.regions.map((reg) => (
                <Text key={reg.id} tag={reg.id}>
                  {localize(reg.label)}
                </Text>
              ))}
            </Picker>
          </Section>
        ) : null}

        <ProviderWidgetStyleSection
          value={widgetStyle.value}
          onChanged={widgetStyle.onChanged}
          previewFamily={widgetStyle.previewFamily}
          onPreviewFamilyChanged={widgetStyle.setPreviewFamily}
        />
        <ProviderWidgetPreviewSection provider={selectedProviderId} value={widgetStyle.value} family={widgetStyle.previewFamily} />

        {hasAnyOnlineFlow ? (
          <Section header={<Text>{localize("在线登录授权")}</Text>}>
            <VStack
              alignment="leading"
              spacing={10}
              listRowSeparator="hidden"
              frame={{ maxWidth: "infinity", alignment: "leading" }}
            >
              {isGoogleOAuth ? (
                <Button
                  buttonStyle={adaptiveProminentButtonStyle()}
                  frame={{ maxWidth: "infinity", alignment: "center" }}
                  disabled={isPresentingBuiltInBrowser}
                  action={handleGoogleOAuthWebLogin}
                >
                  <HStack
                    frame={{ maxWidth: "infinity", alignment: "center" }}
                    alignment="center"
                    spacing={8}
                    padding={{ vertical: 4 }}
                  >
                    <Image systemName="sparkles.tv.fill" font="subheadline" />
                    <Text
                      font="subheadline"
                      fontWeight="semibold"
                      lineLimit={isEnglish ? undefined : 1}
                      multilineTextAlignment="center"
                    >
                      {localize(isPresentingBuiltInBrowser
                        ? "正在等待授权…"
                        : "Google 网页登录授权")}
                    </Text>
                  </HStack>
                </Button>
              ) : null}

              {isTraeAuth ? (
                <Button
                  buttonStyle={adaptiveProminentButtonStyle()}
                  frame={{ maxWidth: "infinity", alignment: "center" }}
                  disabled={isPresentingBuiltInBrowser}
                  action={handleTraeWebLogin}
                >
                  <HStack
                    frame={{ maxWidth: "infinity", alignment: "center" }}
                    alignment="center"
                    spacing={8}
                    padding={{ vertical: 4 }}
                  >
                    <Image
                      systemName="person.badge.key.fill"
                      font="subheadline"
                    />
                    <Text
                      font="subheadline"
                      fontWeight="semibold"
                      lineLimit={isEnglish ? undefined : 1}
                      multilineTextAlignment="center"
                    >
                      {localize(isPresentingBuiltInBrowser
                        ? "正在等待登录…"
                        : "Trae 网页登录授权")}
                    </Text>
                  </HStack>
                </Button>
              ) : null}

              {isCodexAuth ? (
                <>
                  <Button
                    buttonStyle={adaptiveProminentButtonStyle()}
                    frame={{ maxWidth: "infinity", alignment: "center" }}
                    disabled={isPresentingBuiltInBrowser}
                    action={handleCodexWebLogin}
                  >
                    <HStack
                      frame={{ maxWidth: "infinity", alignment: "center" }}
                      alignment="center"
                      spacing={8}
                      padding={{ vertical: 4 }}
                    >
                      <Image
                        systemName="person.crop.circle.badge.checkmark"
                        font="subheadline"
                      />
                      <Text
                        font="subheadline"
                        fontWeight="semibold"
                        lineLimit={isEnglish ? undefined : 1}
                        multilineTextAlignment="center"
                      >
                        {localize(isPresentingBuiltInBrowser
                          ? "正在等待登录…"
                          : "OpenAI 网页登录授权 (推荐)")}
                      </Text>
                    </HStack>
                  </Button>

                  <Divider />

                  <Button
                    buttonStyle={adaptiveSecondaryButtonStyle()}
                    frame={{ maxWidth: "infinity", alignment: "center" }}
                    matchedTransitionSource={
                      props.zoomNamespace
                        ? {
                            id: "add-account-device-oauth",
                            namespace: props.zoomNamespace,
                          }
                        : undefined
                    }
                    action={() => setIsDeviceLoginPresented(true)}
                  >
                    <HStack
                      frame={{ maxWidth: "infinity", alignment: "center" }}
                      alignment="center"
                      spacing={8}
                      padding={{ vertical: 4 }}
                    >
                      <Image
                        systemName="qrcode.viewfinder"
                        font="subheadline"
                      />
                      <Text
                        font="subheadline"
                        fontWeight="medium"
                        lineLimit={isEnglish ? undefined : 1}
                        multilineTextAlignment="center"
                      >
                        {localize("设备码授权登录 (CLI 方式)")}</Text>
                    </HStack>
                  </Button>
                </>
              ) : null}

              {!isCodexAuth && supportsDeviceOrPollFlow ? (
                <Button
                  buttonStyle={adaptiveProminentButtonStyle()}
                  frame={{ maxWidth: "infinity", alignment: "center" }}
                  matchedTransitionSource={
                    props.zoomNamespace
                      ? {
                          id: "add-account-device-oauth",
                          namespace: props.zoomNamespace,
                        }
                      : undefined
                  }
                  action={() => setIsDeviceLoginPresented(true)}
                >
                  <HStack
                    frame={{ maxWidth: "infinity", alignment: "center" }}
                    alignment="center"
                    spacing={8}
                    padding={{ vertical: 4 }}
                  >
                    <Image
                      systemName={
                        isTrueDeviceCode
                          ? "qrcode.viewfinder"
                          : "person.badge.key.fill"
                      }
                      font="subheadline"
                    />
                    <Text
                      font="subheadline"
                      fontWeight="semibold"
                      lineLimit={isEnglish ? undefined : 1}
                      multilineTextAlignment="center"
                    >
                      {localize(isTrueDeviceCode ? "设备码授权登录" : "网页登录授权")}
                    </Text>
                  </HStack>
                </Button>
              ) : null}

              {(isCodexAuth || supportsDeviceOrPollFlow) && supportsWebViewFlow ? (
                <Divider />
              ) : null}

              {supportsWebViewFlow ? (
                <Button
                  buttonStyle={
                    isCodexAuth || supportsDeviceOrPollFlow
                      ? adaptiveSecondaryButtonStyle()
                      : adaptiveProminentButtonStyle()
                  }
                  frame={{ maxWidth: "infinity", alignment: "center" }}
                  disabled={isPresentingBuiltInBrowser}
                  action={handleBuiltInBrowserWebLogin}
                >
                  <HStack
                    frame={{ maxWidth: "infinity", alignment: "center" }}
                    alignment="center"
                    spacing={8}
                    padding={{ vertical: 4 }}
                  >
                    <Image
                      systemName="person.badge.key.fill"
                      font="subheadline"
                    />
                    <Text
                      font="subheadline"
                      fontWeight="semibold"
                      lineLimit={isEnglish ? undefined : 1}
                      multilineTextAlignment="center"
                    >
                      {localize(isPresentingBuiltInBrowser
                        ? "正在等待登录完成…"
                        : "网页登录获取凭证")}
                    </Text>
                  </HStack>
                </Button>
              ) : null}

              <Divider />

              <Button
                buttonStyle={adaptiveSecondaryButtonStyle()}
                frame={{ maxWidth: "infinity", alignment: "center" }}
                action={handleImportFromKeychain}
              >
                <HStack
                  frame={{ maxWidth: "infinity", alignment: "center" }}
                  alignment="center"
                  spacing={8}
                  padding={{ vertical: 4 }}
                >
                  <Image systemName="key.fill" font="subheadline" />
                  <Text
                    font="subheadline"
                    fontWeight="medium"
                    lineLimit={isEnglish ? undefined : 1}
                    multilineTextAlignment="center"
                  >
                    {localize("从钥匙串导入凭据")}</Text>
                </HStack>
              </Button>
            </VStack>
          </Section>
        ) : (
          <Section header={<Text>{localize("登录与凭据导入")}</Text>}>
            <VStack
              alignment="leading"
              spacing={10}
              listRowSeparator="hidden"
              frame={{ maxWidth: "infinity", alignment: "leading" }}
            >
              <Button
                buttonStyle={adaptiveSecondaryButtonStyle()}
                frame={{ maxWidth: "infinity", alignment: "center" }}
                action={handleImportFromKeychain}
              >
                <HStack
                  frame={{ maxWidth: "infinity", alignment: "center" }}
                  alignment="center"
                  spacing={8}
                  padding={{ vertical: 4 }}
                >
                  <Image systemName="key.fill" font="subheadline" />
                  <Text
                    font="subheadline"
                    fontWeight="medium"
                    lineLimit={isEnglish ? undefined : 1}
                    multilineTextAlignment="center"
                  >
                    {localize("从钥匙串导入凭据")}</Text>
                </HStack>
              </Button>
            </VStack>
          </Section>
        )}

        <Section
          header={<Text>{localize(meta.credentialLabel)}</Text>}
          footer={
            meta.credentialHelp ? <Text>{localize(meta.credentialHelp)}</Text> : undefined
          }
        >
          {showPlainCredential ? (
            <TextField
              title={localize(meta.credentialLabel)}
              value={rawCredential}
              prompt={localize(meta.credentialPrompt)}
              textInputAutocapitalization="never"
              autocorrectionDisabled={true}
              onChanged={setRawCredential}
            />
          ) : (
            <SecureField
              title={localize(meta.credentialLabel)}
              value={rawCredential}
              prompt={localize(meta.credentialPrompt)}
              onChanged={setRawCredential}
            />
          )}

          <HStack>
            <Button
              title={localize("粘贴剪贴板")}
              systemImage="doc.on.clipboard"
              buttonStyle="borderless"
              action={handlePasteClipboard}
            />
            <Spacer />
            <Button
              title={localize(showPlainCredential ? "隐藏明文" : "显示明文")}
              systemImage={showPlainCredential ? "eye.slash" : "eye"}
              buttonStyle="borderless"
              action={() => setShowPlainCredential(!showPlainCredential)}
            />
          </HStack>
        </Section>

        {errorMessage ? (
          <Section header={<Text>{localize("提示")}</Text>}>
            <Text foregroundStyle="systemRed">{localize(errorMessage)}</Text>
          </Section>
        ) : null}
      </Form>
  )

  if (props.embedded || props.isPushed) {
    return formContent
  }

  return <NavigationStack>{formContent}</NavigationStack>
}

export function ProviderPickerSheet(props: {
  selectedId?: ProviderId | null
  defaultSynchronizable: boolean
  embedded?: boolean
  zoomNamespace?: any
  navigationTransition?: { type: "zoom"; sourceID: string | number; namespace: any }
  onAccountCreated: (
    account: SubscriptionAccount,
    envelope: ProviderCredentialEnvelope,
    widgetStyle?: WidgetStyleSelection,
  ) => void
  onClose: () => void
}) {
  const { selectedId, onClose, onAccountCreated, embedded = false } = props
  const [searchText, setSearchText] = useState<string>("")
  const [routeFilter, setRouteFilter] = useState<
    ProviderRouteCategory | "all"
  >("all")
  const [selectedProviderForForm, setSelectedProviderForForm] = useState<{
    provider: ProviderId
    nonce: number
  } | null>(null)

  const isEnglish = getDashboardLanguage() === "en"
  const HeadingLayout = isEnglish ? FlowLayout : HStack
  const filteredProviders = useMemo(
    () => searchProviders(searchText, routeFilter),
    [searchText, routeFilter, getDashboardLanguage()]
  )
  const grouped = useMemo(
    () => groupProvidersAlphabetically(filteredProviders),
    [filteredProviders]
  )

  const handleAddProvider = (providerId: ProviderId) => {
    setSelectedProviderForForm({
      provider: providerId,
      nonce: Date.now(),
    })
  }

  if (isNativeMac && selectedProviderForForm) {
    return (
      <AddAccountSheet
        key={`mac-add-form-${selectedProviderForForm.provider}-${selectedProviderForForm.nonce}`}
        initialProviderId={selectedProviderForForm.provider}
        defaultSynchronizable={props.defaultSynchronizable}
        startWithPicker={false}
        embedded={embedded}
        isPushed={true}
        onCancel={() => setSelectedProviderForForm(null)}
        onAccountCreated={(account, envelope, style) => {
          onAccountCreated(account, envelope, style)
          setSelectedProviderForForm(null)
        }}
      />
    )
  }

  const listContent = isNativeMac ? (
    <ScrollView navigationTitle={localize(`选择供应商 (${filteredProviders.length})`)} toolbar={{
      cancellationAction: embedded ? undefined : <Button title={localize("关闭")} action={onClose} />,
    }}>
      <MacPageContent>
        <TextField
          title={localize("搜索")}
          prompt={localize("搜索 78 家 AI 供应商名称或域名")}
          value={searchText}
          onChanged={setSearchText}
          frame={{ maxWidth: "infinity", minHeight: 34 }}
        />
        <Picker title={localize("接入路径筛选")} value={routeFilter} onChanged={(v: string) => setRouteFilter(v as ProviderRouteCategory | "all")} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text tag="all">{localize("全部路径 (78)")}</Text>
          <Text tag="direct_api">{localize("直连 API 密钥 (39)")}</Text>
          <Text tag="gateway">{localize("自建/聚合网关 (5)")}</Text>
          <Text tag="device_oauth">{localize("OAuth 设备码与轮询 (7)")}</Text>
          <Text tag="google_oauth">{localize("Google 原生 OAuth (1)")}</Text>
          <Text tag="web_session">{localize("Web 会话与工作台 (25)")}</Text>
        </Picker>
        <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {grouped.flatMap((group) => [
            <Text key={`mac-letter-${group.letter}`} font="headline" foregroundStyle="secondaryLabel" padding={{ top: 8 }}>{group.letter}</Text>,
            ...group.items.map((item) => (
              <Button key={item.id} buttonStyle="plain" action={() => handleAddProvider(item.id)}>
                <HStack alignment="center" spacing={12} padding={12} frame={{ maxWidth: "infinity", alignment: "leading" }}
                  {...glassCardSurface(providerCardFill(item.id), 14)}>
                  <ProviderIconView provider={item.id} size={36} />
                  <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                    <HStack spacing={6}>
                      <Text font="headline" lineLimit={1}>{localize(item.displayName)}</Text>
                      <Text font="caption2" foregroundStyle="secondaryLabel" padding={{ horizontal: 6, vertical: 1 }} background={<Capsule fill="quaternarySystemFill" />} lineLimit={1}>
                        {localize(loginMethodBadgeText(item.loginMethod))}
                      </Text>
                    </HStack>
                    <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={2}>{localize(item.endpointSummary)}</Text>
                  </VStack>
                  <Image systemName="chevron.right" font="caption" foregroundStyle="secondaryLabel" />
                </HStack>
              </Button>
            )),
          ])}
        </VStack>
      </MacPageContent>
    </ScrollView>
  ) : (
    <List
      navigationTitle={localize(`选择供应商 (${filteredProviders.length})`)}
      tint="systemIndigo"
      navigationBarTitleDisplayMode="inline"
      navigationTransition={embedded ? props.navigationTransition : undefined}
      listStyle="insetGroup"
      listSectionIndexVisibility="automatic"
      searchable={{
        value: searchText,
        onChanged: setSearchText,
        prompt: localize("搜索 78 家 AI 供应商名称或域名"),
      }}
      toolbar={{
        cancellationAction: embedded ? undefined : (
          <Button title={localize("关闭")} action={onClose} />
        ),
      }}
      navigationDestination={{
        isPresented: Boolean(selectedProviderForForm),
        onChanged: (open) => {
          if (!open) setSelectedProviderForForm(null)
        },
        content: selectedProviderForForm ? (
          <AddAccountSheet
            key={`add-form-${selectedProviderForForm.provider}-${selectedProviderForForm.nonce}`}
            initialProviderId={selectedProviderForForm.provider}
            defaultSynchronizable={props.defaultSynchronizable}
            startWithPicker={false}
            embedded={embedded}
            isPushed={true}
            zoomNamespace={props.zoomNamespace}
            navigationTransition={
              embedded && props.zoomNamespace
                ? {
                    type: "zoom",
                    sourceID: `picker-add-${selectedProviderForForm.provider}`,
                    namespace: props.zoomNamespace,
                  }
                : undefined
            }
            onCancel={() => setSelectedProviderForForm(null)}
            onAccountCreated={(account, envelope, style) => {
              onAccountCreated(account, envelope, style)
              setSelectedProviderForForm(null)
            }}
          />
        ) : (
          <Text> </Text>
        ),
      }}
    >
      <Section>
        <Picker
          title={localize("接入路径筛选")}
          value={routeFilter}
          onChanged={(v: string) =>
            setRouteFilter(v as ProviderRouteCategory | "all")
          }
        >
          <Text tag="all">{localize("全部路径 (78)")}</Text>
          <Text tag="direct_api">{localize("直连 API 密钥 (39)")}</Text>
          <Text tag="gateway">{localize("自建/聚合网关 (5)")}</Text>
          <Text tag="device_oauth">{localize("OAuth 设备码与轮询 (7)")}</Text>
          <Text tag="google_oauth">{localize("Google 原生 OAuth (1)")}</Text>
          <Text tag="web_session">{localize("Web 会话与工作台 (25)")}</Text>
        </Picker>
      </Section>

      {grouped.map((group) => (
        <Section
          key={group.letter}
          header={<Text>{group.letter}</Text>}
          sectionIndexLabel={group.letter}
        >
          {group.items.map((item: ProviderMeta) => (
            <DisclosureGroup
              key={item.id}
              label={
                <HStack alignment="center" spacing={12}>
                  <ProviderIconView provider={item.id} size={38} />
                  <VStack alignment="leading" spacing={3}>
                    <HeadingLayout spacing={6}>
                      <Text font={isEnglish ? "subheadline" : "headline"} lineLimit={isEnglish ? undefined : 1}>
                        {localize(item.displayName)}
                      </Text>
                      <Text
                        font="caption2"
                        fontWeight="medium"
                        foregroundStyle="secondaryLabel"
                        padding={{ horizontal: 6, vertical: 1 }}
                        background={<Capsule fill="quaternarySystemFill" />}
                        lineLimit={isEnglish ? undefined : 1}
                      >
                        {localize(loginMethodBadgeText(item.loginMethod))}
                      </Text>
                    </HeadingLayout>
                    <Text
                      font="caption"
                      foregroundStyle="secondaryLabel"
                      lineLimit={isEnglish ? 2 : 1}
                    >
                      {localize(item.endpointSummary)}
                    </Text>
                  </VStack>
                  <Spacer />
                  {selectedId === item.id ? (
                    <Image
                      systemName="checkmark"
                      font="subheadline"
                      fontWeight="semibold"
                      foregroundStyle="accentColor"
                    />
                  ) : null}
                </HStack>
              }
            >
              <VStack
                alignment="leading"
                spacing={10}
                padding={{ top: 8, bottom: 4 }}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
              >
                <LabeledContent
                  title={localize("接入分类")}
                  value={localize(routeCategoryTitle(item.routeCategory))}
                />
                <LabeledContent
                  title={localize("凭证类型")}
                  value={localize(item.credentialLabel)}
                />
                <LabeledContent
                  title={localize("认证机制")}
                  value={localize(item.authSummary)}
                />
                <LabeledContent
                  title={localize("直连端点")}
                  value={localize(item.endpointSummary)}
                />

                {item.webSessionProfile ? (
                  <LabeledContent
                    title={localize("Cookie 白名单")}
                    value={item.webSessionProfile.cookieNames.join(", ")}
                  />
                ) : null}

                <Button
                  buttonStyle={adaptiveProminentButtonStyle()}
                  frame={{ maxWidth: "infinity", alignment: "center" }}
                  matchedTransitionSource={
                    embedded && props.zoomNamespace
                      ? {
                          id: `picker-add-${item.id}`,
                          namespace: props.zoomNamespace,
                        }
                      : undefined
                  }
                  action={() => handleAddProvider(item.id)}
                >
                  <HStack
                    frame={{ maxWidth: "infinity", alignment: "center" }}
                    alignment="center"
                    spacing={6}
                    padding={{ vertical: 2 }}
                  >
                    <Image systemName="plus.circle.fill" font="subheadline" />
                    <Text
                      font="subheadline"
                      fontWeight="semibold"
                      lineLimit={isEnglish ? undefined : 1}
                      multilineTextAlignment="center"
                    >
                      {localize(`添加 ${item.displayName} 账号`)}
                    </Text>
                  </HStack>
                </Button>
              </VStack>
            </DisclosureGroup>
          ))}
        </Section>
      ))}
    </List>
  )

  return embedded ? listContent : <NavigationStack>{listContent}</NavigationStack>
}
