import type { DeviceSession } from "rsd-sdk"
import { readImageStatus, type ImageStatus } from "../../kit/imageMounter"
import { api } from "../runtime"
import { sessionOwner } from "../session"

export interface DeveloperSnapshot extends ImageStatus {
  debugService: string | null
}

export async function readDeveloperState(session: DeviceSession): Promise<DeveloperSnapshot> {
  const status = await readImageStatus(sessionOwner(session))
  return { ...status, debugService: api.pickDebugService(session.handshake) }
}
