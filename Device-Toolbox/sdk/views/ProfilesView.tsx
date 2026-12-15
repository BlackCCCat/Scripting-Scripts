import { tr } from "../../core/i18n";
import {
  Button,
  HStack,
  Image,
  LazyVStack,
  Spacer,
  Text,
  TextField,
  VStack,
  useEffect,
  useMemo,
  useState,
} from "scripting"
import type { DeviceSession, InstalledConfigurationProfile } from "rsd-sdk"
import { describeError } from "../../core/debug"
import {
  flushConfigurationProfiles,
  installConfigurationProfile,
  readConfigurationProfiles,
  removeConfigurationProfile,
  type MobileConfigSnapshot,
} from "../remote/mobileConfig"
import {
  installProvisioningProfile,
  readProvisioningProfileDetail,
  removeExpiredProvisioningProfiles,
  removeProvisioningProfile,
  type ProfileDetailSnapshot,
} from "../remote/profileActions"
import {
  readProvisioningProfiles,
  type ProvisioningProfileItem,
  type ProfilesSnapshot,
} from "../remote/profiles"
import { MobileConfigPanel } from "./MobileConfigPanel"
import { ProfileDetailSheet } from "./ProfileDetailSheet"
import { formatServiceBytes } from "./format"
import { TaskStatusSection } from "./TaskStatus"
import {
  BentoCard,
  CompactButton,
  DividerLine,
  INK,
  MUTED,
  MetricTile,
  PageCanvas,
  SegmentedPills,
  StatusPill,
  barButton,
  hapticError,
  hapticSuccess,
  toneColor,
} from "./design"

interface ProfilesViewProps {
  session: DeviceSession
}

type ProfileMode = "provisioning" | "mobileconfig"

const MODE_OPTIONS = [
  { get label() { return tr("签名描述文件") }, value: "provisioning" as const },
  { get label() { return tr("配置描述文件") }, value: "mobileconfig" as const },
]

function statusMeta(status: ProvisioningProfileItem["status"]) {
  switch (status) {
    case "valid":
      return { text: tr("有效"), tone: "green" as const }
    case "expiring":
      return { text: tr("即将过期"), tone: "orange" as const }
    case "expired":
      return { text: tr("已过期"), tone: "red" as const }
    default:
      return { text: tr("未知"), tone: "neutral" as const }
  }
}

export function ProfilesView({ session }: ProfilesViewProps) {
  const [mode, setMode] = useState<ProfileMode>("provisioning")
  const [snapshot, setSnapshot] = useState<ProfilesSnapshot | null>(null)
  const [mcSnapshot, setMcSnapshot] = useState<MobileConfigSnapshot | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isMutating, setIsMutating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [detail, setDetail] = useState<ProfileDetailSnapshot | null>(null)

  const load = async (targetMode: ProfileMode = mode, force = false) => {
    if (!force) {
      if (targetMode === "provisioning" && snapshot !== null) return
      if (targetMode === "mobileconfig" && mcSnapshot !== null) return
    }
    setIsLoading(true)
    setError(null)
    try {
      if (targetMode === "provisioning") {
        setSnapshot(await readProvisioningProfiles(session))
      } else {
        setMcSnapshot(await readConfigurationProfiles(session))
      }
    } catch (err) {
      setError(describeError(err))
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    setSnapshot(null)
    setMcSnapshot(null)
    setDetail(null)
    void load(mode, true)
  }, [session])

  useEffect(() => {
    void load(mode, false)
  }, [mode])

  const handleInstall = async () => {
    if (isMutating) return
    try {
      const picked = await DocumentPicker.pickFiles({ allowsMultipleSelection: false })
      if (!picked || picked.length === 0) return

      setIsMutating(true)
      setError(null)
      setNote(null)
      if (mode === "provisioning") {
        const installed = await installProvisioningProfile(session, { localPath: picked[0] })
        setNote(tr("签名描述文件安装成功：{0}", installed.name || installed.uuid))
      } else {
        const installed = await installConfigurationProfile(session, { localPath: picked[0] })
        setNote(tr("配置描述文件已下发（请在设备确认）：{0}", installed.displayName))
      }
      hapticSuccess()
      await load(mode, true)
    } catch (err) {
      hapticError()
      setError(describeError(err))
    } finally {
      setIsMutating(false)
    }
  }

  const handleInspectDetail = async (uuid: string) => {
    const cached = snapshot?.detailsByUuid[uuid]
    if (cached) {
      setDetail(cached)
      hapticSuccess()
      return
    }
    if (isMutating) return
    setIsMutating(true)
    setError(null)
    try {
      const snap = await readProvisioningProfileDetail(session, uuid)
      setDetail(snap)
      hapticSuccess()
    } catch (err) {
      hapticError()
      setError(describeError(err))
    } finally {
      setIsMutating(false)
    }
  }

  const handleRemoveProvisioning = async (item: ProvisioningProfileItem) => {
    if (isMutating) return
    const ok = await Dialog.confirm({
      title: tr("移除描述文件「{0}」", item.name),
      message: tr("UUID: {0}\n确定从设备移除此描述文件吗？", item.uuid),
      confirmLabel: tr("移除"),
      cancelLabel: tr("取消"),
    })
    if (!ok) return

    setIsMutating(true)
    setError(null)
    setNote(null)
    try {
      await removeProvisioningProfile(session, item.uuid)
      if (detail?.uuid === item.uuid) setDetail(null)
      hapticSuccess()
      setNote(tr("已移除描述文件：{0}", item.name))
      await load("provisioning", true)
    } catch (err) {
      hapticError()
      setError(describeError(err))
    } finally {
      setIsMutating(false)
    }
  }

  const handleRemoveExpired = async () => {
    if (isMutating || !snapshot || snapshot.expiredCount === 0) return
    const ok = await Dialog.confirm({
      title: tr("清理已过期签名描述文件"),
      message: tr("检测到 {0} 个已过期描述文件，确定批量从设备移除吗？", snapshot.expiredCount),
      confirmLabel: tr("立即清理"),
      cancelLabel: tr("取消"),
    })
    if (!ok) return

    setIsMutating(true)
    setError(null)
    setNote(null)
    try {
      const result = await removeExpiredProvisioningProfiles(session)
      setDetail(null)
      hapticSuccess()
      setNote(
        result.failed.length > 0
          ? tr("已清理 {0} 个过期描述文件，{1} 个移除失败", result.removed.length, result.failed.length)
          : tr("已清理 {0} 个过期描述文件", result.removed.length),
      )
      await load("provisioning", true)
    } catch (err) {
      hapticError()
      setError(describeError(err))
    } finally {
      setIsMutating(false)
    }
  }

  const handleFlushConfig = async () => {
    if (isMutating) return
    setIsMutating(true)
    setError(null)
    try {
      await flushConfigurationProfiles(session)
      hapticSuccess()
      setNote(tr("已向 MCInstall 发送 Flush 指令"))
      await load("mobileconfig", true)
    } catch (err) {
      hapticError()
      setError(describeError(err))
    } finally {
      setIsMutating(false)
    }
  }

  const handleRemoveConfig = async (item: InstalledConfigurationProfile) => {
    if (isMutating) return
    const ok = await Dialog.confirm({
      title: tr("移除配置「{0}」", item.displayName),
      message: tr("Identifier: {0}\n确定从设备移除此配置描述文件吗？", item.identifier),
      confirmLabel: tr("移除"),
      cancelLabel: tr("取消"),
    })
    if (!ok) return

    setIsMutating(true)
    setError(null)
    setNote(null)
    try {
      const res = await removeConfigurationProfile(session, item.identifier, {
        uuid: item.uuid,
        version: item.version,
      })
      hapticSuccess()
      setNote(res.removed ? tr("已移除配置描述文件：{0}", item.displayName) : tr("设备上未找到该配置描述文件"))
      await load("mobileconfig", true)
    } catch (err) {
      hapticError()
      setError(describeError(err))
    } finally {
      setIsMutating(false)
    }
  }

  const allProfiles = snapshot?.profiles ?? []
  const validCount = useMemo(
    () => allProfiles.filter(item => item.status === "valid").length,
    [allProfiles],
  )
  const filteredProfiles = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return allProfiles
    return allProfiles.filter(item =>
      item.name.toLowerCase().includes(needle)
      || item.teamName.toLowerCase().includes(needle)
      || item.appId.toLowerCase().includes(needle)
      || item.uuid.toLowerCase().includes(needle),
    )
  }, [allProfiles, query])

  return (
    <PageCanvas
      pageTitle={tr("描述文件管理")}
      onRefresh={() => load(mode, true)}
      trailingAction={barButton(tr("安装"), "square.and.arrow.down", () => { void handleInstall() })}
      detailSheet={{
        isPresented: detail !== null,
        onChanged: presented => {
          if (!presented) setDetail(null)
        },
        content: detail ? (
          <ProfileDetailSheet detail={detail} onClose={() => setDetail(null)} />
        ) : <VStack />,
      }}
    >
      <SegmentedPills
        options={MODE_OPTIONS}
        value={mode}
        onChanged={next => {
          setNote(null)
          setMode(next)
        }}
        isDisabled={isMutating}
      />

      <TaskStatusSection
        isLoading={isLoading}
        loadingText={mode === "provisioning" ? tr("正在读取签名描述文件…") : tr("正在读取配置描述文件…")}
        error={error}
        onRetry={() => { void load(mode, true) }}
      />

      {note ? <Text font="caption" foregroundStyle={toneColor("green")}>{note}</Text> : null}

      {mode === "mobileconfig" ? (
        <MobileConfigPanel
          snapshot={mcSnapshot}
          isMutating={isMutating}
          onFlush={() => { void handleFlushConfig() }}
          onRemove={item => { void handleRemoveConfig(item) }}
        />
      ) : snapshot ? (
        <>
          <HStack spacing={10} frame={{ maxWidth: "infinity" }}>
            <MetricTile
              label={tr("已安装")}
              value={String(allProfiles.length)}
              subtitle={tr("{0} 有效 · {1} 过期", validCount, snapshot.expiredCount)}
              tone="blue"
              systemName="checkmark.seal.fill"
            />
            <MetricTile
              label={tr("合计大小")}
              value={formatServiceBytes(snapshot.totalBytes)}
              subtitle={tr("CMS/DER 格式")}
              tone="neutral"
              systemName="doc.text.fill"
            />
          </HStack>

          {allProfiles.length > 0 ? (
            <BentoCard contentPadding={0} cornerRadius={14}>
              <HStack spacing={10} frame={{ maxWidth: "infinity", minHeight: 44 }} padding={{ horizontal: 14 }}>
                <Image systemName="magnifyingglass" font={15} foregroundStyle={MUTED} />
                <TextField
                  title={tr("搜索名称、团队、App ID 或 UUID")}
                  prompt={tr("搜索名称、团队、App ID 或 UUID")}
                  value={query}
                  onChanged={setQuery}
                  autocorrectionDisabled
                  textInputAutocapitalization="never"
                  font="subheadline"
                />
                {query ? (
                  <Button buttonStyle="plain" accessibilityLabel={tr("清空搜索")} action={() => setQuery("")}>
                    <Image systemName="xmark.circle.fill" foregroundStyle={MUTED} frame={{ width: 32, height: 40 }} />
                  </Button>
                ) : null}
              </HStack>
            </BentoCard>
          ) : null}

          {snapshot.expiredCount > 0 ? (
            <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
              <CompactButton
                title={tr("清理过期 ({0})", snapshot.expiredCount)}
                systemImage="trash.slash"
                tone="orange"
                isDisabled={isMutating}
                action={() => { void handleRemoveExpired() }}
              />
              <Spacer />
            </HStack>
          ) : null}

          {filteredProfiles.length === 0 ? (
            <Text font="footnote" foregroundStyle={MUTED} frame={{ maxWidth: "infinity", minHeight: 56 }}>
              {allProfiles.length === 0 ? tr("暂无已安装的签名描述文件") : tr("没有匹配的描述文件")}
            </Text>
          ) : (
            <LazyVStack alignment="leading" spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              {filteredProfiles.map(item => {
                const badge = statusMeta(item.status)
                return (
                  <BentoCard key={item.uuid} contentPadding={14} spacing={8}>
                    <Text font="headline" foregroundStyle={INK} lineLimit={2} truncationMode="middle">
                      {item.name}
                    </Text>
                    <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
                      <StatusPill text={badge.text} tone={badge.tone} showDot />
                      {item.isWildcard ? <StatusPill text={tr("通配")} tone="blue" /> : null}
                      <Spacer />
                      <Text font="caption" foregroundStyle={MUTED}>{tr("到期日")}</Text>
                      <Text font="caption" monospacedDigit foregroundStyle={MUTED}>
                        {item.expiresAt ? item.expiresAt.toISOString().slice(0, 10) : "-"}
                      </Text>
                    </HStack>
                    <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                      <Text font="footnote" foregroundStyle={INK} lineLimit={1}>{item.teamName}</Text>
                      <Text
                        font="caption" monospaced foregroundStyle={MUTED}
                        lineLimit={1} truncationMode="middle"
                      >
                        {item.appId}
                      </Text>
                      <Text font="caption" monospaced foregroundStyle={MUTED} lineLimit={1} truncationMode="middle">
                        UUID: {item.uuid}
                      </Text>
                    </VStack>
                    <DividerLine />

                    <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
                      <CompactButton
                        title={tr("权限详情")}
                        systemImage="list.bullet.rectangle"
                        tone="blue"
                        isDisabled={isMutating}
                        action={() => { void handleInspectDetail(item.uuid) }}
                      />
                      <Spacer />
                      <CompactButton
                        title={tr("移除")}
                        systemImage="trash"
                        tone="red"
                        isDisabled={isMutating}
                        action={() => { void handleRemoveProvisioning(item) }}
                      />
                    </HStack>
                  </BentoCard>
                )
              })}
            </LazyVStack>
          )}
        </>
      ) : null}
    </PageCanvas>
  )
}
