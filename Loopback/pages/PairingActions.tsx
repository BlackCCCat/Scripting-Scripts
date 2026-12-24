import { Button, Divider, HStack, Image, Spacer, Text, VStack, useEffect, useRef, useState } from "scripting"
import { tx } from "../core/i18n"
import { canPairLocally } from "../core/pairingPublisher"
import { trackPairing } from "../kit/pairingStatus"
import { pairDevice } from "../kit/pairDevice"
import { loadIdleSettings } from "../kit/idle"
import { pairingDisplayName } from "../core/bonjour"
import { accent, detail, glass, Panel, secondaryButton, primaryButton } from "./Glass"
import { copyWithFeedback } from "./common"
import { run } from "./TunnelState"

type Props = { busy: boolean; connected: boolean; onSaved: () => void }

export function PairingActions({ busy, connected, onSaved }: Props) {
  const [prompt, setPrompt] = useState<{ code: string; kept: boolean } | null>(null)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])
  const available = canPairLocally()
  const disabled = busy || connected || !available

  function start() {
    if (disabled || controller.current) return
    const attempt = new AbortController()
    controller.current = attempt
    run(async () => {
      try {
        const saved = await trackPairing(attempt.signal, (report) =>
          pairDevice(attempt.signal, (code, kept) => setPrompt(code ? { code, kept } : null), report),
        )
        if (saved) onSaved()
      } finally {
        controller.current = null
      }
    })
  }

  if (prompt) {
    const name = pairingDisplayName()
    const steps = [
      tx("打开「设置」中的「隐私与安全性」。", "Open Settings → Privacy & Security."),
      tx(`进入「开发者模式」，选择「与 ${name} 配对」。`, `Open Developer Mode and select Pair with ${name}.`),
      tx("先输入设备密码，再输入上方 PIN。", "Enter your passcode, then the PIN above."),
    ]
    return (
      <VStack alignment="leading" spacing={15}>
        <Panel controls header={<Text>{tx("输入这个 PIN", "Enter this PIN")}</Text>}>
          <VStack spacing={4}>
            <HStack frame={{ minHeight: 64 }}>
              <Text font="largeTitle" fontWeight="semibold" fontDesign="monospaced" lineLimit={1} minScaleFactor={0.65}>
                {prompt.code.slice(0, 3) + " " + prompt.code.slice(3)}
              </Text>
              <Spacer />
              <Button
                title={tx("复制", "Copy")}
                systemImage="doc.on.doc"
                buttonStyle={secondaryButton}
                action={() => copyWithFeedback(prompt.code)}
              />
            </HStack>
            <Divider />
          </VStack>
          <Button role="cancel" buttonStyle={secondaryButton} action={() => controller.current?.abort()}>
            <Text foregroundStyle="systemRed" frame={{ maxWidth: "infinity", minHeight: 44 }} contentShape="rect">
              {tx("取消配对", "Cancel Pairing")}
            </Text>
          </Button>
        </Panel>
        {!prompt.kept ? (
          <Text foregroundStyle="systemOrange" font="footnote">
            {tx(
              "后台保活未启动，切换到设置时可能中断。请检查定位授权或音频占用。",
              "Keep-alive failed. Switching to Settings may interrupt pairing. Check location access or audio availability.",
            )}
          </Text>
        ) : null}
        <Panel
          header={<Text>{tx("在系统设置中完成配对", "Finish in Settings")}</Text>}
          footer={<Text>{tx("部分系统的配对入口在「开发者 → 配对」。", "On some versions, look under Developer → Pairing.")}</Text>}
        >
          {steps.map((step, n) => (
            <HStack key={n} spacing={12}>
              <Text
                font="subheadline"
                fontWeight="semibold"
                foregroundStyle={accent}
                frame={{ width: 26, height: 26 }}
                {...(glass ? { glassEffect: "circle" as const } : { background: { style: "thinMaterial", shape: "circle" } as const })}
              >
                {n + 1}
              </Text>
              <Text font="callout">{step}</Text>
            </HStack>
          ))}
        </Panel>
      </VStack>
    )
  }

  if (connected) return null
  const hint = !available
    ? tx("当前版本缺少 Python，请导入已有记录。", "Python is unavailable. Import an existing record.")
    : loadIdleSettings().keepAliveMode === "location"
      ? tx(
          "配对期间临时使用粗略定位保活，不读取坐标。",
          "Pairing temporarily uses coarse location to stay active without reading coordinates.",
        )
      : tx("配对期间临时使用后台音频保活。", "Pairing temporarily uses background audio.")
  return (
    <VStack alignment="center" spacing={10} frame={{ maxWidth: "infinity" }} padding={{ vertical: 8 }}>
      <Text font="title3" fontWeight="semibold">
        {tx("配对这台设备", "Pair This Device")}
      </Text>
      <Text font="subheadline" foregroundStyle="secondaryLabel" multilineTextAlignment="center">
        {tx("先在系统设置中开启开发者模式。", "Enable Developer Mode in Settings first.")}
      </Text>
      <Button disabled={disabled} action={start} buttonStyle={primaryButton}>
        <HStack spacing={8} frame={{ width: 280, minHeight: 46, alignment: "center" }} contentShape="capsule">
          <Image systemName="link" accessibilityHidden />
          <Text>{tx("本机配对", "Pair on This Device")}</Text>
        </HStack>
      </Button>
      <Text font="footnote" foregroundStyle={detail} multilineTextAlignment="center" frame={{ maxWidth: "infinity" }}>
        {hint}
      </Text>
    </VStack>
  )
}
