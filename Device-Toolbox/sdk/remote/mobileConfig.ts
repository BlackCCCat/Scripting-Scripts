import { tr } from "../../core/i18n";
import { api } from "../runtime"
import type { InstalledConfigurationProfile, CloudConfigurationInfo, DeviceSession, ParsedConfigurationProfile, RemoveConfigurationProfileResult } from "rsd-sdk"

export interface MobileConfigSnapshot {
  profiles: InstalledConfigurationProfile[]
  cloudConfig: CloudConfigurationInfo | null
  supervisedCount: number
}

function readLocalBytes(path: string): Uint8Array {
  const bytes = FileManager.readAsBytesSync(path)
  if (!bytes || bytes.length === 0) {
    throw new Error(tr("所选配置描述文件为空或无法读取。"))
  }
  return bytes
}

export async function readConfigurationProfiles(session: DeviceSession): Promise<MobileConfigSnapshot> {
  const mc = await api.MobileConfigClient.open(session, { label: "device-toolbox-mcinstall" })
  try {
    const list = await mc.getProfileList()
    let cloudConfig: CloudConfigurationInfo | null = null
    try {
      cloudConfig = await mc.getCloudConfiguration()
    } catch {
      cloudConfig = null
    }
    return {
      profiles: list.profiles,
      cloudConfig,
      supervisedCount: list.profiles.filter(item => item.isManaged).length,
    }
  } finally {
    await mc.close()
  }
}

export async function installConfigurationProfile(
  session: DeviceSession,
  input: { localPath?: string; bytes?: Uint8Array },
): Promise<ParsedConfigurationProfile> {
  const payload = input.bytes ?? (input.localPath ? readLocalBytes(input.localPath) : null)
  if (!payload || payload.length === 0) {
    throw new Error(tr("请先选择有效的 .mobileconfig 文件。"))
  }
  const parsed = api.parseConfigurationProfile(payload)
  const mc = await api.MobileConfigClient.open(session, { label: "device-toolbox-mcinstall" })
  try {
    await mc.installProfile(payload)
    return parsed
  } finally {
    await mc.close()
  }
}

export async function removeConfigurationProfile(
  session: DeviceSession,
  identifier: string,
  meta?: { uuid: string; version?: number },
): Promise<RemoveConfigurationProfileResult> {
  const mc = await api.MobileConfigClient.open(session, { label: "device-toolbox-mcinstall" })
  try {
    return await mc.removeProfile(identifier, meta)
  } finally {
    await mc.close()
  }
}

export async function flushConfigurationProfiles(session: DeviceSession): Promise<void> {
  const mc = await api.MobileConfigClient.open(session, { label: "device-toolbox-mcinstall" })
  try {
    await mc.flush()
  } finally {
    await mc.close()
  }
}
