import { getDashboardLanguage, localize } from "../utils/localization"
import {
  Button,
  Divider,
  Form,
  HStack,
  Image,
  NavigationStack,
  ProgressView,
  ScrollView,
  Section,
  Text,
  useEffect,
  useState,
  VStack,
} from "scripting"
import {
  beginDeviceOrPollLogin,
  pollDeviceOrPollLogin,
} from "../services/provider_auth"
import {
  ProviderCredentialEnvelope,
  ProviderId,
  ProviderLoginSession,
} from "../models/types"
import { getProviderMeta } from "../utils/providers_catalog"
import { ProviderCardBackground } from "./ProviderCardBackground"
import { ProviderIconView } from "./ProviderIconView"
import {
  adaptiveProminentButtonStyle,
  adaptiveSecondaryButtonStyle,
} from "../utils/theme"
import { isNativeMac } from "../utils/platform"
import { MacCard, MacPageContent } from "./MacPageLayout"

export function DeviceCodeLoginSheet(props: {
  provider: ProviderId
  region?: string
  embedded?: boolean
  navigationTransition?: { type: "zoom"; sourceID: string | number; namespace: any }
  onCancel: () => void
  onCompleted: (envelope: ProviderCredentialEnvelope) => void
}) {
  const { provider, region, onCancel, onCompleted } = props
  const meta = getProviderMeta(provider)
  const isTrueDevice =
    provider === "copilot" || provider === "kimiCode" || provider === "codex"
  const isEnglish = getDashboardLanguage() === "en"
  const [session, setSession] = useState<ProviderLoginSession | null>(null)
  const [statusText, setStatusText] = useState<string>(
    "正在申请授权会话…"
  )
  const [isPolling, setIsPolling] = useState<boolean>(false)
  const [errorText, setErrorText] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const created = await beginDeviceOrPollLogin(
          provider,
          UUID.string(),
          region
        )
        if (cancelled) return
        setSession(created)
        setStatusText(
          created.userCode
            ? "已生成设备授权码，点击打开授权页面进行确认"
            : "点击打开网页完成登录授权后，将自动同步凭证"
        )
      } catch (err) {
        if (cancelled) return
        setErrorText(
          err instanceof Error ? err.message : "发起授权失败"
        )
      }
    })()
    return () => {
      cancelled = true
    }
  }, [provider, region])

  const handleCopyCode = async () => {
    if (session?.userCode) {
      await Pasteboard.setString(session.userCode)
      HapticFeedback.lightImpact()
      setStatusText(`已复制授权码 ${session.userCode}`)
    }
  }

  const handlePollOnce = async (targetSession?: ProviderLoginSession) => {
    const activeSession = targetSession ?? session
    if (!activeSession || isPolling) return
    setIsPolling(true)
    setErrorText(null)
    try {
      const progress = await pollDeviceOrPollLogin(activeSession)
      if (progress.status === "completed") {
        const parsed = JSON.parse(
          progress.credential
        ) as ProviderCredentialEnvelope
        onCompleted(parsed)
        return
      }
      setStatusText(
        activeSession.userCode
          ? "尚未检测到授权完成，请在浏览器中输入设备码确认后再验证"
          : "尚未检测到授权完成，请在浏览器中完成登录授权后再点击验证"
      )
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : "验证授权状态失败")
    } finally {
      setIsPolling(false)
    }
  }

  const handleOpenAuthPage = async () => {
    if (!session?.authorizationURL) return
    try {
      if (session.userCode) {
        await Pasteboard.setString(session.userCode)
        HapticFeedback.lightImpact()
      }
      // macOS 使用系统浏览器。打开动作立即返回，授权完成后由用户点击“立即验证”。
      if (isNativeMac) {
        const opened = await Safari.openURL(session.authorizationURL)
        if (!opened) throw new Error("系统浏览器未能打开授权页面")
        setStatusText(session.userCode
          ? "授权页面已在系统浏览器打开，完成设备码确认后返回此处验证"
          : "授权页面已在系统浏览器打开，完成登录后返回此处验证")
        return
      }
      try {
        await Safari.present(session.authorizationURL, false)
      } catch {
        await Safari.openURL(session.authorizationURL)
      }
      await handlePollOnce(session)
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : "无法打开授权页面")
    }
  }

  if (isNativeMac) {
    const macContent = (
      <ScrollView
        navigationTitle={localize(`${meta.displayName} ${session?.userCode || isTrueDevice ? "设备码授权" : "网页授权"}`)}
        toolbar={{ cancellationAction: props.embedded ? undefined : <Button title={localize("关闭")} action={onCancel} /> }}
      >
        <MacPageContent>
          <HStack alignment="center" spacing={12} padding={16} frame={{ maxWidth: "infinity", alignment: "leading" }}
            background={<ProviderCardBackground provider={provider} />}>
            <ProviderIconView provider={provider} size={46} />
            <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <Text font="title2" fontWeight="semibold">{localize(meta.displayName)}</Text>
              <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={2}>{localize(statusText)}</Text>
            </VStack>
          </HStack>
          {session ? (
            <MacCard title={localize(session.userCode ? "设备授权码与在线验证" : "网页授权在线验证")}>
              {session.userCode ? <Text font="title" fontWeight="semibold" monospaced={true} frame={{ maxWidth: "infinity", alignment: "center" }}>{session.userCode}</Text> : null}
              {session.userCode ? <Button title={localize("复制授权码")} systemImage="doc.on.doc" buttonStyle="bordered" frame={{ maxWidth: "infinity", alignment: "center" }} action={handleCopyCode} /> : null}
              <Button title={localize(session.userCode ? "打开授权页面" : "打开网页登录")} systemImage="safari" buttonStyle="borderedProminent" frame={{ maxWidth: "infinity", alignment: "center" }} action={handleOpenAuthPage} />
              <Button title={localize(isPolling ? "正在核对授权结果…" : "已完成授权，立即验证")} systemImage="checkmark.seal.fill" buttonStyle="bordered" frame={{ maxWidth: "infinity", alignment: "center" }} disabled={isPolling} action={() => handlePollOnce()} />
            </MacCard>
          ) : (
            <HStack spacing={10} padding={16} frame={{ maxWidth: "infinity", alignment: "leading" }}><ProgressView progressViewStyle="circular" /><Text foregroundStyle="secondaryLabel" lineLimit={2}>{localize(statusText)}</Text></HStack>
          )}
          {errorText ? <Text foregroundStyle="systemRed">{localize(errorText)}</Text> : null}
        </MacPageContent>
      </ScrollView>
    )
    return props.embedded ? macContent : <NavigationStack>{macContent}</NavigationStack>
  }

  const content = (
    <Form
      tint="systemIndigo"
      navigationTransition={props.navigationTransition}
      navigationTitle={localize(`${meta.displayName} ${session?.userCode || isTrueDevice ? "设备码授权" : "网页授权"}`)}
      navigationBarTitleDisplayMode="inline"
      toolbar={{
        cancellationAction: props.embedded ? undefined : (
          <Button title={localize("关闭")} action={onCancel} />
        ),
      }}
    >
        <Section>
          <HStack
            alignment="center"
            spacing={10}
            listRowInsets={0}
            padding={12}
            listRowBackground={<ProviderCardBackground provider={provider} />}
          >
            <ProviderIconView provider={provider} size={46} />
            <VStack alignment="leading" spacing={2}>
              <Text font="title3" fontWeight="semibold">{localize(meta.displayName)}</Text>
              <Text font="caption" foregroundStyle="secondaryLabel">
                {localize(statusText)}
              </Text>
            </VStack>
          </HStack>
        </Section>

        {session ? (
          <Section
            header={
              <Text>
                {localize(session.userCode ? "设备授权码与在线验证" : "网页授权在线验证")}
              </Text>
            }
          >
            <VStack
              alignment="leading"
              spacing={10}
              listRowSeparator="hidden"
              frame={{ maxWidth: "infinity", alignment: "leading" }}
            >
              {session.userCode ? (
                <VStack spacing={5} padding={{ vertical: 10 }} frame={{ maxWidth: "infinity" }}>
                  <Text font="caption" foregroundStyle="secondaryLabel">{localize("设备授权码")}</Text>
                  <Text font="title" fontWeight="semibold" monospaced={true}
                    foregroundStyle="label" multilineTextAlignment="center"
                    fixedSize={{ horizontal: false, vertical: true }}
                  >
                    {session.userCode}
                  </Text>
                </VStack>
              ) : null}

              {session.userCode ? <Divider /> : null}

              {session.userCode ? (
                <Button
                  buttonStyle={adaptiveSecondaryButtonStyle()}
                  frame={{ maxWidth: "infinity", alignment: "center" }}
                  action={handleCopyCode}
                >
                  <HStack
                    frame={{ maxWidth: "infinity", alignment: "center" }}
                    alignment="center"
                    spacing={6}
                    padding={{ vertical: 2 }}
                  >
                    <Image systemName="doc.on.doc" font="subheadline" />
                    <Text
                      font="subheadline"
                      fontWeight="medium"
                      lineLimit={isEnglish ? undefined : 1}
                      multilineTextAlignment="center"
                    >
                      {localize("复制授权码")}</Text>
                  </HStack>
                </Button>
              ) : null}

              {session.userCode ? <Divider /> : null}

              <Button
                buttonStyle={adaptiveProminentButtonStyle()}
                frame={{ maxWidth: "infinity", alignment: "center" }}
                action={handleOpenAuthPage}
              >
                <HStack
                  frame={{ maxWidth: "infinity", alignment: "center" }}
                  alignment="center"
                  spacing={6}
                  padding={{ vertical: 4 }}
                >
                  <Image systemName="safari" font="subheadline" />
                  <Text
                    font="subheadline"
                    fontWeight="semibold"
                    lineLimit={isEnglish ? undefined : 1}
                    multilineTextAlignment="center"
                  >
                    {localize(session.userCode ? "打开授权页面" : "打开网页登录")}
                  </Text>
                </HStack>
              </Button>

              <Divider />

              <Button
                buttonStyle={adaptiveSecondaryButtonStyle()}
                frame={{ maxWidth: "infinity", alignment: "center" }}
                disabled={isPolling}
                action={() => handlePollOnce()}
              >
                <HStack
                  frame={{ maxWidth: "infinity", alignment: "center" }}
                  alignment="center"
                  spacing={6}
                  padding={{ vertical: 4 }}
                >
                  <Image systemName="checkmark.seal.fill" font="subheadline" />
                  <Text
                    font="subheadline"
                    fontWeight="medium"
                    lineLimit={isEnglish ? undefined : 1}
                    multilineTextAlignment="center"
                  >
                    {localize(isPolling ? "正在核对授权结果…" : "已完成授权，立即验证")}
                  </Text>
                </HStack>
              </Button>
            </VStack>
          </Section>
        ) : (
          <Section>
            <HStack spacing={10}>
              <ProgressView progressViewStyle="circular" />
              <Text foregroundStyle="secondaryLabel">{localize(statusText)}</Text>
            </HStack>
          </Section>
        )}

        {errorText ? (
          <Section header={<Text>{localize("错误详情")}</Text>}>
            <Text foregroundStyle="systemRed">{localize(errorText)}</Text>
          </Section>
        ) : null}
      </Form>
  )

  if (props.embedded) {
    return content
  }

  return <NavigationStack>{content}</NavigationStack>
}
