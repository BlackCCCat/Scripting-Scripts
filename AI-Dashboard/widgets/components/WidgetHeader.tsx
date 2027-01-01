import { ProviderIconView } from "../../components/ProviderIconView"
import { localizeAccountName } from "../../utils/providers_catalog"
import { localize } from "../../utils/localization"
import {
  Capsule,
  HStack,
  Spacer,
  Text,
  VStack,
} from "scripting"
import type { VirtualNode } from "scripting"
import type { WidgetAccountData } from "../types"
import { getQuotaStatusColor, widgetProviderTitle } from "../utils"
import { WidgetQuotaStatusDot } from "./WidgetQuotaStatusDot"

export function WidgetHeader(props: {
  account: WidgetAccountData
  showIcon?: boolean
  narrow?: boolean
  adaptTransparent?: boolean
  trailing?: VirtualNode
}) {
  const { account, adaptTransparent = false, trailing } = props
  const statusColor = account.statusColor ?? getQuotaStatusColor(account.worstUsedPercentage)

  const name = localizeAccountName(account.provider, widgetProviderTitle(account))
  const plan = account.planName ? (
    <Text font={8} fontWeight="bold" foregroundStyle="secondaryLabel"
      padding={{ horizontal: 5, vertical: 1 }} background={<Capsule fill="quaternarySystemFill" />}
      lineLimit={1} minScaleFactor={props.showIcon ? 0.7 : undefined}>
      {localize(account.planName)}
    </Text>
  ) : null
  const tickets = account.codexResetCardsCount !== undefined ? (
    <Text font={7.5} fontWeight="bold" foregroundStyle="systemIndigo"
      padding={{ horizontal: 4, vertical: 1 }} background={<Capsule fill="quaternarySystemFill" />}
      lineLimit={1}>
      {`🎟️ x${account.codexResetCardsCount}`}
    </Text>
  ) : null
  const icon = props.showIcon ? <ProviderIconView provider={account.provider} size={12} rawEmblemOnly /> : null
  const dot = (
    <WidgetQuotaStatusDot usedPercentage={account.worstUsedPercentage} overallStatus={account.overallStatus}
      statusColor={statusColor} adaptTransparent={adaptTransparent} isCompact={true} baseSize={5.5} />
  )

  if (props.narrow) {
    return (
      <VStack alignment="leading" spacing={3}>
        <HStack spacing={4}>
          {icon}
          <Text font={11} fontWeight="bold" foregroundStyle="label" lineLimit={1} minScaleFactor={0.65}>{name}</Text>
        </HStack>
        <HStack spacing={3} frame={{ maxWidth: "infinity" }}>
          {plan}
          {tickets}
          <Spacer minLength={0} />
          {dot}
          {trailing}
        </HStack>
      </VStack>
    )
  }

  return (
    <HStack alignment="center" spacing={props.showIcon ? 3 : 6} frame={{ maxWidth: "infinity" }}>
      <HStack alignment="center" spacing={props.showIcon ? 3 : 5}>
        {icon}
        <Text font={13} fontWeight="bold" foregroundStyle="label" lineLimit={1}
          minScaleFactor={props.showIcon ? 0.65 : trailing ? 0.75 : undefined}>
          {name}
        </Text>
        {plan}
        {tickets}
      </HStack>

      <Spacer minLength={trailing ? 0 : undefined} />

      <HStack alignment="center" spacing={4}>
        {dot}
        {trailing}
      </HStack>
    </HStack>
  )
}
