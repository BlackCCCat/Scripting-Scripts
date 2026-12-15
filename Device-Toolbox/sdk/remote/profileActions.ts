import { tr } from "../../core/i18n";
import { api } from "../runtime"
import type { ProvisioningProfile, DeviceSession, RemoveExpiredResult } from "rsd-sdk"
import { formatValue } from "./service"

export interface ProfileDetailSnapshot {
  uuid: string
  name: string
  teamName: string
  applicationIdentifier: string
  bundleIdPattern: string
  isWildcard: boolean
  teamIdentifiers: string[]
  platforms: string[]
  certificateCount: number
  provisionedDeviceCount: number
  isUniversal: boolean
  getTaskAllow: boolean
  creationDate: string
  expirationDate: string
  entitlementRows: Array<{ key: string; value: string }>
  rawPlistXml: string
}

function readLocalBytes(path: string): Uint8Array {
  const bytes = FileManager.readAsBytesSync(path)
  if (!bytes || bytes.length === 0) {
    throw new Error(tr("所选描述文件为空或无法读取。"))
  }
  return bytes
}

export function buildProvisioningProfileDetail(
  profile: ProvisioningProfile,
  fallbackUuid = "",
): ProfileDetailSnapshot {
  const entitlementRows = Object.entries(profile.entitlements)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, val]) => ({ key, value: formatValue(val) }))

  return {
    uuid: profile.uuid || fallbackUuid,
    name: profile.name || tr("未命名描述文件"),
    teamName: profile.teamName ?? "-",
    applicationIdentifier: profile.applicationIdentifier ?? "-",
    bundleIdPattern: profile.bundleIdPattern ?? "-",
    isWildcard: profile.isWildcard,
    teamIdentifiers: profile.teamIdentifiers,
    platforms: profile.platforms,
    certificateCount: profile.developerCertificates.length,
    provisionedDeviceCount: profile.provisionedDevices?.length ?? 0,
    isUniversal: profile.provisionsAllDevices,
    getTaskAllow: profile.getTaskAllow,
    creationDate: formatValue(profile.creationDate ?? undefined),
    expirationDate: formatValue(profile.expirationDate ?? undefined),
    entitlementRows,
    rawPlistXml: profile.xml,
  }
}

export async function installProvisioningProfile(
  session: DeviceSession,
  input: { localPath?: string; bytes?: Uint8Array },
): Promise<ProvisioningProfile> {
  const profileBytes = input.bytes ?? (input.localPath ? readLocalBytes(input.localPath) : null)
  if (!profileBytes || profileBytes.length === 0) {
    throw new Error(tr("请先选择有效的 .mobileprovision 文件。"))
  }
  const client = await api.MisagentClient.open(session, { label: "device-toolbox" })
  try {
    return await client.installProfile(profileBytes)
  } finally {
    await client.close()
  }
}

export async function removeProvisioningProfile(
  session: DeviceSession,
  uuid: string,
): Promise<void> {
  const trimmed = uuid.trim()
  if (!trimmed) throw new Error(tr("描述文件 UUID 不能为空。"))
  const client = await api.MisagentClient.open(session, { label: "device-toolbox" })
  try {
    await client.remove(trimmed)
  } finally {
    await client.close()
  }
}

export async function removeExpiredProvisioningProfiles(
  session: DeviceSession,
): Promise<RemoveExpiredResult> {
  const client = await api.MisagentClient.open(session, { label: "device-toolbox" })
  try {
    return await client.removeExpired()
  } finally {
    await client.close()
  }
}

export async function readProvisioningProfileDetail(
  session: DeviceSession,
  uuid: string,
): Promise<ProfileDetailSnapshot> {
  const client = await api.MisagentClient.open(session, { label: "device-toolbox" })
  try {
    const profile = await client.getByUuid(uuid)
    if (!profile) {
      throw new Error(tr("未找到 UUID 为 {0} 的描述文件。", uuid))
    }
    return buildProvisioningProfileDetail(profile, uuid)
  } finally {
    await client.close()
  }
}
