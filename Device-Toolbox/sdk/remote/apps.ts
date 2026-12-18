import { api } from "../runtime"
import type { DeviceSession, PlistDict } from "rsd-sdk"
import { asDict, asString } from "./service"

const CONTAINER_APP_ATTRIBUTES = [
  "CFBundleIdentifier",
  "CFBundleDisplayName",
  "CFBundleName",
  "SignerIdentity",
  "UIFileSharingEnabled",
  "Entitlements",
]

const STORE_SIGNER = "Apple iPhone OS Application Signing"

export interface HouseArrestQuickApp {
  bundleId: string
  name: string
  supportsDocuments: boolean
  supportsContainer: boolean
  signerIdentity: string
}

export type AppLookupScope = "User" | "System" | "Any"

// SDK 自行解码 plist。让 installation_proxy 用 Browse 分帧返回，避免整份清单同时解码。
export async function browseApps(session: DeviceSession, applicationType: AppLookupScope, returnAttributes: string[]) {
  const installer = await api.InstallationProxy.open(session, { label: "device-toolbox" })
  try {
    const rows = await installer.browse({ applicationType, returnAttributes })
    const result: Record<string, PlistDict> = {}
    for (const row of rows) {
      const id = asString(row.CFBundleIdentifier)
      if (id) result[id] = row
    }
    return result
  } finally {
    await installer.close()
  }
}

export async function readHouseArrestQuickApps(session: DeviceSession): Promise<HouseArrestQuickApp[]> {
  return prioritizeHouseArrestApps(await browseApps(session, "User", CONTAINER_APP_ATTRIBUTES))
}

export function prioritizeHouseArrestApps(result: PlistDict): HouseArrestQuickApp[] {
  const entries: HouseArrestQuickApp[] = []
  for (const [key, value] of Object.entries(result)) {
    const entry = asDict(value)
    if (!entry) continue
    const bundleId = asString(entry.CFBundleIdentifier) ?? key
    const signerIdentity = asString(entry.SignerIdentity) ?? ""
    const entitlements = asDict(entry.Entitlements)
    const getTaskAllow = entitlements?.["get-task-allow"] === true
    const fileSharing = entry.UIFileSharingEnabled === true
    const nonStoreSigner = signerIdentity.length > 0 && signerIdentity !== STORE_SIGNER
    const supportsContainer = getTaskAllow || (nonStoreSigner && !signerIdentity.includes("Distribution"))
    const supportsDocuments = supportsContainer || fileSharing
    entries.push({
      bundleId,
      name: asString(entry.CFBundleDisplayName) ?? asString(entry.CFBundleName) ?? bundleId,
      supportsDocuments,
      supportsContainer,
      signerIdentity,
    })
  }
  const score = (app: HouseArrestQuickApp) => {
    if (app.supportsContainer) return 3
    if (app.supportsDocuments) return 2
    if (app.signerIdentity && app.signerIdentity !== STORE_SIGNER) return 1
    return 0
  }
  entries.sort((left, right) => {
    const diff = score(right) - score(left)
    if (diff !== 0) return diff
    return left.name.localeCompare(right.name, "zh-CN")
  })
  return entries
}
