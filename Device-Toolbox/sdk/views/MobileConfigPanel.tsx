import { tr } from "../../core/i18n";
import { HStack, LazyVStack, Spacer, Text, VStack } from "scripting"
import type { InstalledConfigurationProfile } from "rsd-sdk"
import type { MobileConfigSnapshot } from "../remote/mobileConfig"
import {
  BentoCard,
  CompactButton,
  DividerLine,
  INK,
  KeyValueRow,
  MUTED,
  MetricTile,
  SectionHeader,
  StatusPill,
} from "./design"

interface MobileConfigPanelProps {
  snapshot: MobileConfigSnapshot | null
  isMutating: boolean
  onFlush: () => void
  onRemove: (item: InstalledConfigurationProfile) => void
}

export function MobileConfigPanel({ snapshot, isMutating, onFlush, onRemove }: MobileConfigPanelProps) {
  if (!snapshot) return null
  const { profiles, cloudConfig, supervisedCount } = snapshot

  return (
    <>
      <HStack spacing={10} frame={{ maxWidth: "infinity" }}>
        <MetricTile
          label={tr("配置描述文件")}
          value={String(profiles.length)}
          subtitle={supervisedCount > 0 ? tr("{0} 个托管", supervisedCount) : tr("常规配置")}
          tone="blue"
          systemName="gearshape.2.fill"
        />
        <MetricTile
          label={tr("设备监督")}
          value={cloudConfig?.isSupervised ? tr("已受监督") : tr("未受监督")}
          subtitle={cloudConfig?.organizationName ?? tr("无云配置")}
          tone={cloudConfig?.isSupervised ? "orange" : "neutral"}
          systemName="shield.lefthalf.filled"
        />
      </HStack>

      <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
        <CompactButton
          title={tr("Flush 刷新队列")}
          systemImage="arrow.triangle.2.circlepath"
          tone="neutral"
          isDisabled={isMutating}
          action={onFlush}
        />
        <Spacer />
      </HStack>

      {cloudConfig ? (
        <BentoCard contentPadding={14} spacing={8}>
          <SectionHeader title={tr("云配置 (DEP / Supervision)")} trailing={cloudConfig.isMandatory ? tr("强制") : tr("可选")} />
          <KeyValueRow label={tr("组织")} value={cloudConfig.organizationName ?? "-"} />
          <KeyValueRow label={tr("允许配对")} value={cloudConfig.allowPairing ? tr("是") : tr("否")} />
          <KeyValueRow label={tr("跳过向导项")} value={String(cloudConfig.skipSetup.length)} showDivider={false} />
        </BentoCard>
      ) : null}

      {profiles.length === 0 ? (
        <Text font="footnote" foregroundStyle={MUTED} frame={{ maxWidth: "infinity", minHeight: 56 }}>
          {tr("暂无已安装的配置描述文件 (.mobileconfig)")}</Text>
      ) : (
        <LazyVStack alignment="leading" spacing={12} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {profiles.map(item => {
            const activeLabel = item.isActive === false ? tr("未激活") : item.isActive === true ? tr("已启用") : tr("已安装")
            const activeTone = item.isActive === false ? "orange" : "green"
            return (
              <BentoCard key={item.identifier} contentPadding={14} spacing={8}>
                <Text font="headline" foregroundStyle={INK} lineLimit={2} truncationMode="middle">
                  {item.displayName}
                </Text>
                <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
                  <StatusPill text={activeLabel} tone={activeTone} showDot />
                  {item.isManaged ? <StatusPill text={tr("托管")} tone="blue" /> : null}
                  {item.removalDisallowed ? <StatusPill text={tr("禁止移除")} tone="red" /> : null}
                  <Spacer />
                  <Text font="caption" monospacedDigit foregroundStyle={MUTED}>
                    v{item.version}
                  </Text>
                </HStack>
                <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  {item.organization ? (
                    <Text font="footnote" foregroundStyle={INK} lineLimit={1}>{item.organization}</Text>
                  ) : null}
                  <Text font="caption" monospaced foregroundStyle={MUTED} lineLimit={2} truncationMode="middle">
                    {item.identifier}
                  </Text>
                  {item.uuid ? (
                    <Text font="caption" monospaced foregroundStyle={MUTED} lineLimit={1} truncationMode="middle">
                      UUID: {item.uuid}
                    </Text>
                  ) : null}
                  {item.payloadTypes.length > 0 ? (
                    <Text font="caption" foregroundStyle={MUTED} lineLimit={2}>
                      {tr("载荷 ({0})：{1}", item.payloadCount, item.payloadTypes.join(", "))}
                    </Text>
                  ) : null}
                </VStack>
                <DividerLine />
                <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
                  <Text font="caption" foregroundStyle={MUTED}>
                    {tr("签名证书 {0} 个", item.signerCertificateCount)}</Text>
                  <Spacer />
                  <CompactButton
                    title={tr("移除")}
                    systemImage="trash"
                    tone="red"
                    isDisabled={isMutating || item.removalDisallowed}
                    action={() => onRemove(item)}
                  />
                </HStack>
              </BentoCard>
            )
          })}
        </LazyVStack>
      )}
    </>
  )
}
