import { WidgetParameterField } from "./WidgetParameterField"
import {
  Button,
  Divider,
  HStack,
  Picker,
  NavigationStack,
  ScrollView,
  SecureField,
  Text,
  TextField,
  useState,
  VStack,
} from "scripting"
import type { ProviderCredentialEnvelope, ProviderMeta } from "../models/types"
import { localize } from "../utils/localization"
import { loginMethodBadgeText, routeCategoryTitle } from "../utils/theme"
import type { useProviderWidgetStyleDraft } from "./ProviderWidgetStyleSection"
import { WidgetProgressStylePicker } from "../widgets/components/WidgetProgressStylePicker"
import { WidgetPreviewSizePicker, widgetPreviewFrame } from "../widgets/components/WidgetPreviewSizePicker"
import { WidgetPreviewCard } from "../widgets/components/WidgetPreviewCard"
import { WidgetRootView } from "../widgets/WidgetRootView"
import { makeWidgetStyleSample } from "../widgets/style_sample"
import { loadDashboardSettings } from "../utils/credential_store"
import { ProviderIconView } from "./ProviderIconView"
import { MacKeychainPicker, type MacCredentialImport } from "./MacKeychainPicker"
import { DeviceCodeLoginSheet } from "./DeviceCodeLoginSheet"
import { MacCard, MacPageContent } from "./MacPageLayout"

export function MacAddAccountView(props: {
  meta: ProviderMeta
  defaultDisplayName: string
  displayName: string
  setDisplayName: (value: string) => void
  widgetParameter: string
  setWidgetParameter: (value: string) => void
  serverAddress: string
  setServerAddress: (value: string) => void
  selectedRegion: string
  setSelectedRegion: (value: string) => void
  rawCredential: string
  setRawCredential: (value: string) => void
  showPlainCredential: boolean
  setShowPlainCredential: (value: boolean) => void
  errorMessage: string | null
  isPresentingBuiltInBrowser: boolean
  isValidatingMuse: boolean
  isGoogleOAuth: boolean
  isTraeAuth: boolean
  isCodexAuth: boolean
  supportsDeviceOrPollFlow: boolean
  isTrueDeviceCode: boolean
  supportsWebViewFlow: boolean
  widgetStyle: ReturnType<typeof useProviderWidgetStyleDraft>
  isDeviceLoginPresented: boolean
  setIsDeviceLoginPresented: (value: boolean) => void
  onCancel: () => void
  onSaveManual: () => void
  onPasteClipboard: () => void
  onImportFromKeychain: MacCredentialImport
  onBuiltInBrowserLogin: () => void
  onGoogleOAuthLogin: () => void
  onTraeLogin: () => void
  onCodexLogin: () => void
  onDeviceCompleted: (envelope: ProviderCredentialEnvelope) => void
  embedded?: boolean
}) {
  const {
    meta,
    defaultDisplayName,
    displayName,
    setDisplayName,
    serverAddress,
    setServerAddress,
    selectedRegion,
    setSelectedRegion,
    rawCredential,
    setRawCredential,
    showPlainCredential,
    setShowPlainCredential,
    errorMessage,
    isPresentingBuiltInBrowser,
    isValidatingMuse,
    isGoogleOAuth,
    isTraeAuth,
    isCodexAuth,
    supportsDeviceOrPollFlow,
    isTrueDeviceCode,
    supportsWebViewFlow,
    widgetStyle,
    isDeviceLoginPresented,
    setIsDeviceLoginPresented,
    onCancel,
    onSaveManual,
    onPasteClipboard,
    onImportFromKeychain,
    onBuiltInBrowserLogin,
    onGoogleOAuthLogin,
    onTraeLogin,
    onCodexLogin,
    onDeviceCompleted,
    embedded = false,
  } = props
  const provider = meta.id
  const [previewSettings] = useState(loadDashboardSettings)
  const previewFrame = widgetPreviewFrame(widgetStyle.previewFamily, 48)
  const previewData = {
    accounts: [{
      ...makeWidgetStyleSample(provider),
      progressStyle: widgetStyle.value === "inherit" ? previewSettings.widgetProgressStyle : widgetStyle.value,
    }],
    widgetQuotaAdaptTransparent: previewSettings.widgetQuotaAdaptTransparent,
  }
  const section = (title: string, children: any, footer?: string) => (
    <MacCard title={title} footer={footer}>{children}</MacCard>
  )
  const authButton = (title: string, systemImage: string, action: () => void, secondary = false, disabled = false) => (
    <Button title={localize(title)} systemImage={systemImage} buttonStyle={secondary ? "bordered" : "borderedProminent"} disabled={disabled} frame={{ maxWidth: "infinity", alignment: "center" }} action={action} />
  )

  const content = (
    <ScrollView
      navigationTitle={localize("添加 AI 供应商")}
      toolbar={{
        cancellationAction: embedded ? undefined : <Button title={localize("取消")} action={onCancel} />,
        confirmationAction: <Button title={localize(isValidatingMuse ? "验证 Muse 账号中…" : "保存")} disabled={!rawCredential.trim() || isValidatingMuse} action={onSaveManual} />,
      }}
      sheet={{
        isPresented: isDeviceLoginPresented,
        onChanged: setIsDeviceLoginPresented,
        content: <DeviceCodeLoginSheet provider={provider} region={selectedRegion} embedded={embedded} onCancel={() => setIsDeviceLoginPresented(false)} onCompleted={(envelope) => { setIsDeviceLoginPresented(false); onDeviceCompleted(envelope) }} />,
      }}
    >
      <MacPageContent>
        {section(localize("服务提供商"), <VStack alignment="leading" spacing={10}>
          <HStack alignment="center" spacing={12}>
            <ProviderIconView provider={provider} size={46} />
            <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <Text font="title2" fontWeight="semibold">{localize(meta.displayName)}</Text>
              <Text font="caption" foregroundStyle="secondaryLabel">{`${localize(routeCategoryTitle(meta.routeCategory))} · ${localize(loginMethodBadgeText(meta.loginMethod))}`}</Text>
            </VStack>
          </HStack>
          <Divider />
          <TextField title={localize("备注名称")} value={displayName} prompt={localize(`默认：${defaultDisplayName}`)} onChanged={setDisplayName} frame={{ maxWidth: "infinity", minHeight: 36 }} />
          <WidgetParameterField value={props.widgetParameter} onChanged={props.setWidgetParameter} />
        </VStack>)}

        {meta.requiresGatewayAddress ? section(localize("网关地址"), <TextField title={localize("服务器地址")} value={serverAddress} prompt={`https://api.example.com:${meta.gatewayDefaultPort ?? "3000"}`} keyboardType="URL" textInputAutocapitalization="never" autocorrectionDisabled={true} onChanged={setServerAddress} frame={{ maxWidth: "infinity", alignment: "leading" }} />, localize("远程网关要求 HTTPS 协议。")) : null}
        {meta.requiresRegion && meta.regions ? section(localize("服务地域"), <Picker title={localize("接入地域")} value={selectedRegion} onChanged={setSelectedRegion} frame={{ maxWidth: "infinity", alignment: "leading" }}>{meta.regions.map((reg) => <Text key={reg.id} tag={reg.id}>{localize(reg.label)}</Text>)}</Picker>) : null}

        {section(localize("Home Screen Widgets"), <VStack alignment="leading" spacing={8}>
          <WidgetProgressStylePicker value={widgetStyle.value} onChanged={widgetStyle.onChanged} allowInherit={true} />
          <WidgetPreviewSizePicker value={widgetStyle.previewFamily} onChanged={widgetStyle.setPreviewFamily} />
          <Text font="caption" foregroundStyle="secondaryLabel">{localize("此样式适用于该供应商的所有账号。")}</Text>
          <VStack alignment="center" spacing={6} frame={{ maxWidth: "infinity", alignment: "center" }}>
            <WidgetPreviewCard {...previewFrame}><WidgetRootView data={previewData} family={widgetStyle.previewFamily} preview={true} /></WidgetPreviewCard>
            <Text font="caption" foregroundStyle="secondaryLabel">{localize("样式示例")}</Text>
          </VStack>
        </VStack>)}

        {section(localize("在线登录"), <VStack alignment="leading" spacing={10}>
          {isGoogleOAuth ? authButton("Google 网页登录授权", "sparkles.tv.fill", onGoogleOAuthLogin, false, isPresentingBuiltInBrowser) : null}
          {isTraeAuth ? authButton("Trae 网页登录授权", "person.badge.key.fill", onTraeLogin, false, isPresentingBuiltInBrowser) : null}
          {isCodexAuth ? <>
            {authButton("OpenAI 网页登录授权 (推荐)", "person.crop.circle.badge.checkmark", onCodexLogin, false, isPresentingBuiltInBrowser)}
            {authButton("设备码授权登录 (CLI 方式)", "qrcode.viewfinder", () => setIsDeviceLoginPresented(true), true)}
          </> : null}
          {!isCodexAuth && supportsDeviceOrPollFlow ? authButton(isTrueDeviceCode ? "设备码授权登录" : "网页登录授权", isTrueDeviceCode ? "qrcode.viewfinder" : "person.badge.key.fill", () => setIsDeviceLoginPresented(true)) : null}
          {supportsWebViewFlow ? authButton("网页登录获取凭证", "person.badge.key.fill", onBuiltInBrowserLogin, true, isPresentingBuiltInBrowser) : null}
          <MacKeychainPicker meta={meta} onImport={onImportFromKeychain} />
        </VStack>)}

        {section(localize(meta.credentialLabel), <VStack alignment="leading" spacing={8}>
          {showPlainCredential ? <TextField title={localize(meta.credentialLabel)} value={rawCredential} prompt={localize(meta.credentialPrompt)} textInputAutocapitalization="never" autocorrectionDisabled={true} onChanged={setRawCredential} frame={{ maxWidth: "infinity", alignment: "leading" }} /> : <SecureField title={localize(meta.credentialLabel)} value={rawCredential} prompt={localize(meta.credentialPrompt)} onChanged={setRawCredential} frame={{ maxWidth: "infinity", alignment: "leading" }} />}
          <HStack spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}><Button title={localize("粘贴剪贴板")} systemImage="doc.on.clipboard" action={onPasteClipboard} /><Button title={localize(showPlainCredential ? "隐藏明文" : "显示明文")} systemImage={showPlainCredential ? "eye.slash" : "eye"} action={() => setShowPlainCredential(!showPlainCredential)} /></HStack>
        </VStack>, meta.credentialHelp ? localize(meta.credentialHelp) : undefined)}

        {errorMessage ? section(localize("提示"), <Text foregroundStyle="systemRed">{localize(errorMessage)}</Text>) : null}
      </MacPageContent>
    </ScrollView>
  )
  return embedded ? content : <NavigationStack>{content}</NavigationStack>
}
