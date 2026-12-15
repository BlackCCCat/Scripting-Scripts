import { tr } from "../../core/i18n";
import { NavigationStack } from "scripting"
import { LazyVStack, Text } from "scripting"
import type { ProfileDetailSnapshot } from "../remote/profileActions"
import {
  BentoCard,
  INK,
  KeyValueRow,
  PageCanvas,
  SectionHeader,
  barButton,
} from "./design"

interface ProfileDetailSheetProps {
  detail: ProfileDetailSnapshot
  onClose: () => void
}

export function ProfileDetailSheet({ detail, onClose }: ProfileDetailSheetProps) {
  return (
    <NavigationStack><PageCanvas
      pageTitle={tr("权限详情")}
      dismissAction={barButton(tr("关闭"), "xmark", onClose, "cancel")}
      trailingAction={barButton(tr("预览 XML"), "doc.text.magnifyingglass", () => { void QuickLook.previewText(detail.rawPlistXml) })}
    >
      <BentoCard contentPadding={14} spacing={10}>
        <Text font="headline" foregroundStyle={INK} lineLimit={3} textSelection>
          {detail.name}
        </Text>
        <KeyValueRow label="App ID" value={detail.applicationIdentifier} monospaced />
        <KeyValueRow
          label={tr("匹配模式")}
          value={detail.isWildcard ? tr("{0} (通配)", detail.bundleIdPattern) : detail.bundleIdPattern}
          monospaced
        />
        <KeyValueRow label="Team ID" value={detail.teamIdentifiers.join(", ") || "-"} monospaced />
        <KeyValueRow label={tr("团队名称")} value={detail.teamName} />
        <KeyValueRow label={tr("平台")} value={detail.platforms.join(", ") || "-"} />
        <KeyValueRow
          label={tr("授权设备")}
          value={detail.isUniversal ? tr("不限设备（企业或通用）") : tr("{0} 台", detail.provisionedDeviceCount)}
        />
        <KeyValueRow label={tr("开发者证书")} value={tr("{0} 张", detail.certificateCount)} />
        <KeyValueRow label={tr("调试授权")} value={detail.getTaskAllow ? tr("允许") : tr("禁止")} />
        <KeyValueRow label="UUID" value={detail.uuid} monospaced />
        <KeyValueRow label={tr("创建时间")} value={detail.creationDate} monospaced />
        <KeyValueRow label={tr("过期时间")} value={detail.expirationDate} monospaced showDivider={false} />
      </BentoCard>

      <SectionHeader title={tr("权限详情")} trailing={tr("{0} 项", detail.entitlementRows.length)} />
      <BentoCard contentPadding={14} spacing={0}>
        <LazyVStack alignment="leading" spacing={9} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          {detail.entitlementRows.map((row, idx) => (
            <KeyValueRow
              key={row.key}
              label={row.key}
              value={row.value}
              monospaced
              showDivider={idx < detail.entitlementRows.length - 1}
            />
          ))}
        </LazyVStack>
      </BentoCard>
    </PageCanvas></NavigationStack>
  )
}
