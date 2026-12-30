import { Button, Divider, HStack, Slider, Spacer, Text, Toggle, VStack, useEffect, useState } from "scripting"
import type { PanelSession, PanelSettings } from "./panelSession"

export function PanelSettingsButton({ settings, update, glass }: {
  settings: PanelSettings
  update: (settings: PanelSettings) => void
  glass: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <Button
      title="浮窗设置"
      help="浮窗设置"
      systemImage="gearshape"
      labelStyle="iconOnly"
      buttonStyle="borderless"
      action={() => setOpen(true)}
      popover={{
        isPresented: open,
        onChanged: setOpen,
        arrowEdge: "top",
        presentationCompactAdaptation: "popover",
        content: (
          <VStack alignment="leading" spacing={14} frame={{ width: 278 }} padding={18}>
            <Text font="headline">浮窗设置</Text>
            <Toggle
              title="显示日志"
              toggleStyle="switch"
              value={settings.showLogs}
              onChanged={showLogs => update({ ...settings, showLogs })}
            />
            <VStack alignment="leading" spacing={5}>
              <Toggle
                title="无选区时自动翻译剪贴板"
                toggleStyle="switch"
                value={settings.autoClipboard}
                onChanged={autoClipboard => update({ ...settings, autoClipboard })}
              />
              <Text font="caption" foregroundStyle="secondaryLabel" fixedSize={{ horizontal: false, vertical: true }}>
                剪贴板文字将发送给已启用的翻译引擎，并保存到翻译历史。
              </Text>
            </VStack>
            <Divider />
            <VStack alignment="leading" spacing={6}>
              <HStack>
                <Text>玻璃背景透明度</Text>
                <Spacer />
                <Text foregroundStyle="secondaryLabel">{glass ? settings.transparency + "%" : "需 macOS 26 或更高版本"}</Text>
              </HStack>
              {glass ? (
                <Slider
                  min={0}
                  max={70}
                  step={5}
                  value={settings.transparency}
                  onChanged={transparency => update({ ...settings, transparency })}
                />
              ) : null}
            </VStack>
          </VStack>
        ),
      }}
    />
  )
}

export function PanelLogs({ session }: { session: PanelSession }) {
  const [lines, setLines] = useState(session.logs)
  useEffect(() => {
    session.onLogs = setLines
    setLines(session.logs)
    return () => { session.onLogs = undefined }
  }, [])
  return (
    <VStack alignment="leading" spacing={8} padding={{ horizontal: 18, bottom: 10 }}>
      <Divider />
      <Text font="subheadline" foregroundStyle="secondaryLabel">运行日志</Text>
      <Text font="caption" textSelection lineSpacing={3}>
        {lines.length ? lines.join("\n") : "等待下一次取词或翻译"}
      </Text>
    </VStack>
  )
}
