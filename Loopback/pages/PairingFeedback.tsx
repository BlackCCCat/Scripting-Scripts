import { Button, HStack, Image, List, ProgressView, Spacer, Text, VStack, useEffect, useState } from "scripting"
import { clearDebugLog, debugLogCount, debugLogText, observePairingLog } from "../core/debug"
import { tx } from "../core/i18n"
import { observePairingResult, pairingResult } from "../kit/pairingStatus"
import { Action, Backdrop, listRowBackground, PageLink, Panel } from "./Glass"
import { copyWithFeedback } from "./common"

export function PairingResult() {
  const [, refresh] = useState(0)
  useEffect(() => observePairingResult(() => refresh((v) => v + 1)), [])
  const result = pairingResult()
  if (!result) return null
  const { phase, message, time } = result
  const success = phase === "success"
  const failed = phase === "failed"
  const working = phase === "working"
  const title = success
    ? tx("配对成功", "Pairing Successful")
    : failed
      ? tx("配对失败", "Pairing Failed")
      : working
        ? tx("配对中", "Pairing in Progress")
        : tx("配对已取消", "Pairing Cancelled")
  return (
    <Panel>
      <HStack spacing={12}>
        {working ? (
          <ProgressView />
        ) : (
          <Image
            font="title2"
            systemName={success ? "checkmark.circle.fill" : failed ? "exclamationmark.circle.fill" : "minus.circle"}
            foregroundStyle={success ? "systemGreen" : failed ? "systemRed" : "secondaryLabel"}
          />
        )}
        <VStack spacing={4} alignment="leading">
          <HStack>
            <Text font="headline">{title}</Text>
            <Spacer />
            {!working ? (
              <Text font="caption" monospacedDigit foregroundStyle="secondaryLabel">
                {time}
              </Text>
            ) : null}
          </HStack>
          {phase !== "cancelled" ? (
            <Text font="subheadline" foregroundStyle="secondaryLabel">
              {success ? tx("配对记录已验证并保存，下次连接可直接使用。", "Pairing verified and saved for future connections.") : message}
            </Text>
          ) : null}
        </VStack>
      </HStack>
    </Panel>
  )
}

const logText = () => debugLogText({ scope: "pairing" })

function usePairingLog() {
  const [, refresh] = useState(0)
  const [copied, setCopied] = useState(false)
  useEffect(() => observePairingLog(() => {
    setCopied(false)
    refresh((v) => v + 1)
  }), [])

  function copy() {
    copyWithFeedback(logText())
    setCopied(true)
  }

  function clear() {
    clearDebugLog("pairing")
  }

  return { count: debugLogCount("pairing"), copied, copy, clear }
}

function LogDetails() {
  const { count, copied, copy } = usePairingLog()
  return (
    <List
      background={<Backdrop />}
      listStyle="insetGroup"
      scrollContentBackground="hidden"
      toolbar={{
        topBarTrailing: (
          <Button
            title={tx("复制配对日志", "Copy Pairing Log")}
            disabled={!count}
            labelStyle="iconOnly"
            systemImage={copied ? "checkmark" : "doc.on.doc"}
            action={copy}
          />
        ),
      }}
      navigationTitle={tx("配对日志", "Pairing Log")}
      navigationBarTitleDisplayMode="inline"
    >
      {count ? (
        logText()
          .split("\n")
          .reverse()
          .map((line, i) => (
            <Text
              key={String(i)}
              listRowBackground={listRowBackground()}
              textSelection
              font="caption"
              fontDesign="monospaced"
            >
              {line}
            </Text>
          ))
      ) : (
        <Text listRowBackground={listRowBackground()} foregroundStyle="secondaryLabel">
          {tx("暂无配对日志", "No pairing logs yet.")}
        </Text>
      )}
    </List>
  )
}

export function PairingLog() {
  const { count, copied, copy, clear } = usePairingLog()
  return (
    <Panel
      controls
      header={<Text>{tx("配对日志", "Pairing Log")}</Text>}
      footer={
        <Text>
          {copied ? tx("已复制配对日志", "Pairing log copied.") : tx("仅保留本次运行的配对日志。", "Logs are kept for this run only.")}
        </Text>
      }
    >
      <PageLink asButton icon="doc.text" label={tx("查看日志", "View Log")} value={String(count)} destination={<LogDetails />} />
      <Action label={tx("复制配对日志", "Copy Pairing Log")} icon="doc.on.doc" disabled={!count} action={copy} />
      <Action label={tx("清空配对日志", "Clear Pairing Log")} icon="trash" destructive disabled={!count} action={clear} />
    </Panel>
  )
}
