import { Button, Picker, Text, useEffect, useRef, useState, VStack } from "scripting"
import type { ProviderCredentialEnvelope, ProviderMeta } from "../models/types"
import { localize } from "../utils/localization"

type StoredKey = { key: string; synchronizable: boolean }

export type MacCredentialImport = (
  value: string,
  metadata?: ProviderCredentialEnvelope["metadata"],
) => void | Promise<void>

function readMetadata(value: string, meta: ProviderMeta) {
  if (!value.startsWith("{")) return
  let parsed: Partial<ProviderCredentialEnvelope>
  try {
    parsed = JSON.parse(value)
  } catch {
    throw new Error("凭证校验未通过，请检查输入格式")
  }
  if (parsed.provider && parsed.provider !== meta.id) {
    throw new Error(`所选凭据不属于 ${meta.displayName}，请重新选择`)
  }
  // WorkBuddy also accepts a native account export without a Dashboard provider ID.
  if (!parsed.provider && meta.id === "workBuddy") return
  if (!parsed.provider || typeof parsed.accessToken !== "string" || !parsed.accessToken.trim()
    || [parsed.metadata?.displayName, parsed.metadata?.serverAddress, parsed.metadata?.region]
      .some(field => field != null && typeof field !== "string")) {
    throw new Error("凭证校验未通过，请检查输入格式")
  }
  return parsed.metadata
}

export function MacKeychainPicker({ meta, editing, onImport }: {
  meta: ProviderMeta
  editing?: boolean
  onImport: MacCredentialImport
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [keys, setKeys] = useState<StoredKey[]>([])
  const [selection, setSelection] = useState(0)
  const pending = useRef(false)
  useEffect(() => () => { pending.current = false }, [])

  const prompt = editing
    ? localize(`选择要更新到 ${meta.displayName} 的新凭据或 API 密钥`)
    : meta.requiresGatewayAddress
      ? localize(`选择 ${meta.displayName} 凭据后，请核对网关地址并点击保存。`)
      : localize(`确认后将使用所选凭据添加 ${meta.displayName} 账号并刷新额度。`)

  const pick = async (stored?: StoredKey) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError("")
    try {
      let value: string | null
      if (stored) {
        value = Keychain.get(stored.key, { synchronizable: stored.synchronizable })
      } else {
        setKeys([])
        try {
          value = await Keychain.pick({ title: localize("从钥匙串导入"), prompt })
        } catch (err) {
          if (!pending.current) return
          // Only offer script-owned credentials when the host lacks a presentation window.
          if (!/presentation window/i.test(String(err))) throw err
          const prefix = `ai_dashboard.cred.${meta.id}`
          const available = [false, true].flatMap(synchronizable =>
            Keychain.keys({ synchronizable })
              .filter(key => key === prefix || key.startsWith(prefix + "."))
              .map(key => ({ key, synchronizable }))
          )
          if (!available.length) throw err
          setKeys(available)
          setSelection(0)
          return
        }
        if (value === null) return
      }
      if (!pending.current) return
      const credential = value?.trim()
      if (!credential) throw new Error("无法读取所选钥匙串项目")
      await onImport(credential, readMetadata(credential, meta))
    } catch (err) {
      if (pending.current) setError(err instanceof Error ? err.message : "从钥匙串导入失败")
    } finally {
      if (pending.current) setBusy(false)
      pending.current = false
    }
  }

  return (
    <VStack alignment="leading" spacing={8} frame={{ maxWidth: "infinity" }}>
      <Button
        title={localize(editing ? "从钥匙串导入新凭据" : "从钥匙串导入凭据")}
        systemImage="key.fill"
        buttonStyle="bordered"
        disabled={busy}
        frame={{ maxWidth: "infinity", alignment: "center" }}
        action={() => pick()}
      />
      {keys.length > 0 ? (
        <VStack alignment="leading" spacing={8}>
          <Text font="caption" foregroundStyle="secondaryLabel">{prompt}</Text>
          <Picker title={localize("当前脚本钥匙串")} value={selection} onChanged={setSelection}>
            {keys.map(({ key, synchronizable }, index) => (
              <Text key={index} tag={index}>{`${key} · ${synchronizable ? "iCloud" : localize("本机")}`}</Text>
            ))}
          </Picker>
          <Button title={localize("导入选中的项目")} disabled={busy} action={() => pick(keys[selection])} />
        </VStack>
      ) : null}
      {error ? <Text foregroundStyle="systemRed">{localize(error)}</Text> : null}
    </VStack>
  )
}
