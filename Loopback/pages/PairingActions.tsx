import { Button, Divider, HStack, Section, Spacer, Text, VStack, useEffect, useRef, useState } from "scripting"
import { tx } from "../core/i18n"
import { canPairLocally } from "../core/pairingPublisher"
import { trackPairing } from "../kit/pairingStatus"
import { pairDevice } from "../kit/pairDevice"
import { loadIdleSettings } from "../kit/idle"
import { pinHint } from "../kit/pinNotice"
import { copyWithFeedback } from "./common"
import { run } from "./TunnelState"

type Props = { busy: boolean; connected: boolean; onSaved: () => void }

export function PairingActions({busy, connected, onSaved}: Props) {
  const [prompt, setPrompt] = useState<{code: string; kept: boolean} | null>(null)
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
        const saved = await trackPairing(attempt.signal, report =>
          pairDevice(attempt.signal, (code, kept) => setPrompt(code ? {code, kept} : null), report))
        if (saved) onSaved()
      } finally {
        controller.current = null
      }
    })
  }

  const warning = prompt && !prompt.kept ? tx(
    "后台保活未启动，切换到设置时可能中断。请检查定位授权或音频占用。\n",
    "Keep-alive failed. Switching to Settings may interrupt pairing. Check location access or audio availability.\n",
  ) : ""
  if (prompt) return <Section header={<Text>{tx("输入这个 PIN", "Enter this PIN")}</Text>}
    footer={<Text>{warning + pinHint()}</Text>}>
    <VStack spacing={0} listRowInsets={{top: 0, leading: 16, bottom: 0, trailing: 16}}
      listRowSeparator={{visibility: "hidden", edges: "bottom"}}>
      <HStack frame={{minHeight: 56}}>
        <Text font="largeTitle" fontWeight="semibold" fontDesign="monospaced">{prompt.code}</Text>
        <Spacer />
        <Button title={tx("复制", "Copy")} systemImage="doc.on.doc" buttonStyle="borderless" action={() => copyWithFeedback(prompt.code)} />
      </HStack>
      <Divider />
    </VStack>
    <Button role="cancel" title={tx("取消配对", "Cancel Pairing")} listRowSeparator={{visibility: "hidden", edges: "top"}}
      action={() => controller.current?.abort()} />
  </Section>

  const hint = connected ? tx("请先断开隧道再配对。", "Disconnect the tunnel before pairing.")
    : !available ? tx("当前版本缺少 Python，请导入已有记录。", "Python is unavailable. Import an existing record.")
    : loadIdleSettings().keepAliveMode === "location"
      ? tx("请先开启开发者模式。配对期间临时使用粗略定位保活，不读取坐标。", "Enable Developer Mode. Pairing temporarily uses coarse location to stay active without reading coordinates.")
      : tx("请先开启开发者模式。配对期间临时使用后台音频保活。", "Enable Developer Mode. Pairing temporarily uses background audio.")
  return <Section header={<Text>{tx("配对这台设备", "Pair This Device")}</Text>} footer={<Text>{hint}</Text>}>
    <Button systemImage="iphone" title={tx("本机配对", "Pair on This Device")} disabled={disabled} action={start} />
  </Section>
}
