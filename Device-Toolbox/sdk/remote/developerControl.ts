import { tr } from "../../core/i18n";
import { api } from "../runtime"
import type { DeviceSession } from "rsd-sdk"

export interface DeveloperPersonalizationSnapshot {
  boardId: number
  chipId: number
  nonceHex: string
  nonceBytes: number
}

export interface MountDeveloperImageInput {
  imageType?: string
  imageBytes: Uint8Array
  signatureBytes: Uint8Array
  trustCacheBytes?: Uint8Array
  onProgress?: (sent: number, total: number) => void
}

export function formatHexCompact(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("")
}

export async function readDeveloperPersonalization(
  session: DeviceSession,
  imageType = api.PERSONALIZED_IMAGE_TYPE,
): Promise<DeveloperPersonalizationSnapshot> {
  const mounter = await api.ImageMounter.open(session, { label: "device-toolbox" })
  try {
    const ids = await mounter.personalizationIdentifiers(imageType)
    const nonce = await mounter.nonce(imageType)
    return {
      boardId: ids.boardId,
      chipId: ids.chipId,
      nonceHex: formatHexCompact(nonce),
      nonceBytes: nonce.length,
    }
  } finally {
    await mounter.close()
  }
}

export async function uploadAndMountDeveloperImage(
  session: DeviceSession,
  input: MountDeveloperImageInput,
): Promise<void> {
  const imageType = input.imageType?.trim() || api.PERSONALIZED_IMAGE_TYPE
  if (input.imageBytes.length === 0) throw new Error(tr("开发者镜像文件为空。"))
  if (input.signatureBytes.length === 0) throw new Error(tr("镜像签名文件为空。"))

  const mounter = await api.ImageMounter.open(session, { label: "device-toolbox" })
  try {
    await mounter.uploadImage(imageType, input.imageBytes, input.signatureBytes, input.onProgress)
    await mounter.mountImage(imageType, input.signatureBytes, input.trustCacheBytes)
  } finally {
    await mounter.close()
  }
}

export async function unmountDeveloperImage(
  session: DeviceSession,
  mountPath?: string,
): Promise<void> {
  const mounter = await api.ImageMounter.open(session, { label: "device-toolbox" })
  try {
    await mounter.unmountImage(mountPath?.trim() || undefined)
  } finally {
    await mounter.close()
  }
}
