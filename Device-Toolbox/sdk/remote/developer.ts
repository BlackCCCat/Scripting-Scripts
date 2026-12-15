import { api } from "../runtime"
import type { MountedImage, DeviceSession } from "rsd-sdk"

export interface DeveloperSnapshot {
  developerMode: boolean | null
  mountedImages: MountedImage[]
  debugService: string | null
}

export async function readDeveloperState(session: DeviceSession): Promise<DeveloperSnapshot> {
  const debugService = api.pickDebugService(session.handshake)
  const mounter = await api.ImageMounter.open(session, { label: "device-toolbox-mounter" })
  try {
    // Query independently. Either status can be unavailable on the current OS.
    let developerMode: boolean | null
    let mountedImages: MountedImage[]
    try {
      developerMode = await mounter.developerModeEnabled()
    } catch {
      developerMode = null
    }
    try {
      mountedImages = await mounter.copyDevices()
    } catch {
      mountedImages = []
    }
    return { developerMode, mountedImages, debugService }
  } finally {
    await mounter.close()
  }
}
