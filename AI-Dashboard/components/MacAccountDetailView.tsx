import { WidgetParameterField } from "./WidgetParameterField"
import { Button, HStack, NavigationStack, ScrollView, SecureField, Text, TextField, Toggle, useState, VStack } from "scripting"
import type { ProviderCredentialEnvelope, ProviderMeta, QuotaSnapshot, SubscriptionAccount } from "../models/types"
import { localize } from "../utils/localization"
import { localizeAccountName } from "../utils/providers_catalog"
import { routeCategoryTitle, loginMethodBadgeText } from "../utils/theme"
import { ProviderIconView } from "./ProviderIconView"
import { ProviderWidgetPreviewSection, ProviderWidgetStyleSection, useProviderWidgetStyleDraft } from "./ProviderWidgetStyleSection"
import { AccountDetailQuotaSection } from "./AccountDetailQuotaSection"
import { MacKeychainPicker, type MacCredentialImport } from "./MacKeychainPicker"
import { DeviceCodeLoginSheet } from "./DeviceCodeLoginSheet"
import { MacCard, MacPageContent } from "./MacPageLayout"

export function MacAccountDetailView(props: {
  account: SubscriptionAccount
  meta: ProviderMeta
  snapshot?: QuotaSnapshot
  isDemoMode: boolean
  animationsEnabled: boolean
  displayName: string
  setDisplayName: (value: string) => void
  widgetParameter: string
  setWidgetParameter: (value: string) => void
  isEnabled: boolean
  setIsEnabled: (value: boolean) => void
  serverAddress: string
  setServerAddress: (value: string) => void
  isApiKeyAccount: boolean
  apiKeyToDisplay: string
  isApiKeyRevealed: boolean
  setIsApiKeyRevealed: (value: boolean) => void
  newCredentialInput: string
  setNewCredentialInput: (value: string) => void
  errorMessage: string | null
  isGoogleOAuth: boolean
  isTraeAuth: boolean
  isCodexAuth: boolean
  supportsDeviceOrPollFlow: boolean
  supportsWebViewFlow: boolean
  isPresentingBuiltInBrowser: boolean
  isReauthenticating: boolean
  widgetStyle: ReturnType<typeof useProviderWidgetStyleDraft>
  isDeviceLoginPresented: boolean
  setIsDeviceLoginPresented: (value: boolean) => void
  onSave: () => void
  onCopyApiKey: () => void
  onImportFromKeychain: MacCredentialImport
  onGoogleOAuthRelogin: () => void
  onTraeRelogin: () => void
  onCodexWebRelogin: () => void
  onBuiltInBrowserRelogin: () => void
  onDeviceCompleted: (envelope: ProviderCredentialEnvelope) => void
  onClose: () => void
  onDelete: () => void
  onRefresh: () => void
  embedded?: boolean
}) {
  const [deletePresented, setDeletePresented] = useState(false)
  const {
    account, meta, snapshot, isDemoMode, animationsEnabled, displayName, setDisplayName,
    widgetParameter, setWidgetParameter, isEnabled, setIsEnabled, serverAddress, setServerAddress,
    isApiKeyAccount, apiKeyToDisplay, isApiKeyRevealed, setIsApiKeyRevealed,
    newCredentialInput, setNewCredentialInput, errorMessage, isGoogleOAuth, isTraeAuth,
    isCodexAuth, supportsDeviceOrPollFlow, supportsWebViewFlow, isPresentingBuiltInBrowser,
    isReauthenticating, widgetStyle, isDeviceLoginPresented, setIsDeviceLoginPresented,
    onSave, onCopyApiKey, onImportFromKeychain, onGoogleOAuthRelogin, onTraeRelogin,
    onCodexWebRelogin, onBuiltInBrowserRelogin, onDeviceCompleted, onClose, onDelete, onRefresh,
    embedded = false,
  } = props
  const card = (title: string, children: any) => <MacCard title={title}>{children}</MacCard>
  const authButton = (title: string, image: string, action: () => void, disabled = false) => <Button title={localize(title)} systemImage={image} buttonStyle="bordered" disabled={disabled} frame={{ maxWidth: "infinity", alignment: "center" }} action={action} />
  const content = (
    <ScrollView
      navigationTitle={localize("账号详情与设置")}
      toolbar={{ cancellationAction: <Button title={localize("关闭")} action={onClose} />, confirmationAction: <Button title={localize("保存")} action={onSave} /> }}
      confirmationDialog={{ title: localize(`确认删除「${localizeAccountName(account.provider, account.displayName)}」？`), titleVisibility: "visible", isPresented: deletePresented, onChanged: setDeletePresented, message: <Text>{localize("删除后将同时清除钥匙串中的凭证与本地缓存快照。")}</Text>, actions: <Button title={localize("删除账号")} role="destructive" action={() => { setDeletePresented(false); onDelete() }} /> }}
      sheet={{ isPresented: isDeviceLoginPresented, onChanged: setIsDeviceLoginPresented, content: <DeviceCodeLoginSheet provider={account.provider} region={account.region} embedded={embedded} onCancel={() => setIsDeviceLoginPresented(false)} onCompleted={(envelope) => { setIsDeviceLoginPresented(false); onDeviceCompleted(envelope) }} /> }}
    >
      <MacPageContent>
        {card(localize("账号"), <HStack alignment="center" spacing={12}><ProviderIconView provider={account.provider} size={44} /><VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}><Text font="title2" fontWeight="semibold">{localizeAccountName(account.provider, account.displayName || meta.displayName)}</Text><Text font="caption" foregroundStyle="secondaryLabel">{`${localize(routeCategoryTitle(meta.routeCategory))} · ${localize(loginMethodBadgeText(meta.loginMethod))}`}</Text></VStack></HStack>)}
        {snapshot ? <AccountDetailQuotaSection snapshot={snapshot} animationsEnabled={animationsEnabled} /> : null}
        {card(localize("基本资料"), (
          <VStack alignment="leading" spacing={8}>
            <TextField title={localize("显示名称")} value={displayName} prompt={localize(meta.displayName)} onChanged={setDisplayName} />
            <WidgetParameterField value={widgetParameter} onChanged={setWidgetParameter} />
            <Toggle title={localize("参与全局一键刷新")} value={isEnabled} onChanged={setIsEnabled} />
          </VStack>
        ))}
        <ProviderWidgetStyleSection value={widgetStyle.value} onChanged={widgetStyle.onChanged} previewFamily={widgetStyle.previewFamily} onPreviewFamilyChanged={widgetStyle.setPreviewFamily} />
        <ProviderWidgetPreviewSection account={account} snapshot={snapshot} isDemoMode={isDemoMode} value={widgetStyle.value} family={widgetStyle.previewFamily} />
        {meta.requiresGatewayAddress ? card(localize("网关地址"), <TextField title={localize("服务器地址")} value={serverAddress} onChanged={setServerAddress} keyboardType="URL" />) : null}
        {isApiKeyAccount && apiKeyToDisplay ? card(localize("API 凭据"), <HStack spacing={8}><Text font="subheadline" monospaced={true} lineLimit={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>{isApiKeyRevealed ? apiKeyToDisplay : "••••••••••••"}</Text><Button title={localize("复制")} systemImage="doc.on.doc" action={onCopyApiKey} /><Button title={localize(isApiKeyRevealed ? "隐藏" : "查看")} systemImage={isApiKeyRevealed ? "eye.slash" : "eye"} action={() => setIsApiKeyRevealed(!isApiKeyRevealed)} /></HStack>) : null}
        {!isDemoMode ? card(localize("重新获取凭证"), (
          <VStack alignment="leading" spacing={8}>
            {isGoogleOAuth ? authButton("Google 网页重新登录", "sparkles.tv.fill", onGoogleOAuthRelogin, isPresentingBuiltInBrowser) : null}
            {isTraeAuth ? authButton("Trae 网页重新登录", "person.badge.key.fill", onTraeRelogin, isReauthenticating) : null}
            {isCodexAuth ? authButton("OpenAI 网页重新登录", "person.crop.circle.badge.checkmark", onCodexWebRelogin, isPresentingBuiltInBrowser) : null}
            {supportsDeviceOrPollFlow ? authButton("设备码重新授权", "qrcode.viewfinder", () => setIsDeviceLoginPresented(true)) : null}
            {supportsWebViewFlow ? authButton("网页重新登录", "safari", onBuiltInBrowserRelogin, isReauthenticating) : null}
            <MacKeychainPicker meta={meta} editing onImport={onImportFromKeychain} />
            <SecureField title={localize(meta.credentialLabel)} value={newCredentialInput} onChanged={setNewCredentialInput} />
          </VStack>
        )) : null}
        {errorMessage ? card(localize("提示"), <Text foregroundStyle="systemRed">{localize(errorMessage)}</Text>) : null}
        <HStack spacing={10} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Button title={localize("立即刷新此账号额度")} systemImage="arrow.clockwise" buttonStyle="bordered" frame={{ maxWidth: "infinity", alignment: "center" }} action={onRefresh} />
          <Button title={localize("删除此账号")} systemImage="trash" role="destructive" buttonStyle="bordered" frame={{ maxWidth: "infinity", alignment: "center" }} action={() => setDeletePresented(true)} />
        </HStack>
      </MacPageContent>
    </ScrollView>
  )
  return embedded ? content : <NavigationStack>{content}</NavigationStack>
}
