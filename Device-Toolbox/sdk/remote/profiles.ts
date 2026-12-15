import { tr } from "../../core/i18n";
import { api } from "../runtime"
import type { ProvisioningProfileStatus, DeviceSession } from "rsd-sdk"
import { buildProvisioningProfileDetail, type ProfileDetailSnapshot } from "./profileActions"

export interface ProvisioningProfileItem {
  uuid: string
  name: string
  teamName: string
  appId: string
  isWildcard: boolean
  expiresAt: Date | null
  status: ProvisioningProfileStatus
}

export interface ProfilesSnapshot {
  profiles: ProvisioningProfileItem[]
  detailsByUuid: Record<string, ProfileDetailSnapshot>
  totalBytes: number
  expiredCount: number
}

export async function readProvisioningProfiles(session: DeviceSession): Promise<ProfilesSnapshot> {
  const misagent = await api.MisagentClient.open(session, { label: "device-toolbox-misagent" })
  try {
    const parsed = await misagent.copyAllParsed()
    let totalBytes = 0
    let expiredCount = 0
    const detailsByUuid: Record<string, ProfileDetailSnapshot> = {}

    const profiles: ProvisioningProfileItem[] = parsed.map((profile, index) => {
      totalBytes += profile.byteLength
      if (profile.status === "expired") expiredCount += 1
      const uuid = profile.uuid || `profile-${index + 1}`
      detailsByUuid[uuid] = buildProvisioningProfileDetail(profile, uuid)
      return {
        uuid,
        name: profile.name || tr("描述文件 #{0}", index + 1),
        teamName: profile.teamName ?? tr("未知团队"),
        appId: profile.applicationIdentifier ?? "",
        isWildcard: profile.isWildcard,
        expiresAt: profile.expirationDate,
        status: profile.status,
      }
    })

    profiles.sort((a, b) => {
      const ta = a.expiresAt?.getTime() ?? 0
      const tb = b.expiresAt?.getTime() ?? 0
      return tb - ta
    })
    return { profiles, detailsByUuid, totalBytes, expiredCount }
  } finally {
    await misagent.close()
  }
}
