import { api } from "../runtime"
import type { DeviceSession, ContainerScope } from "rsd-sdk"
import { readAfcEntries, type AfcEntryItem } from "./afc"

export async function listAppContainer(
  session: DeviceSession,
  bundleId: string,
  scope: ContainerScope,
  subPath?: string,
): Promise<{ root: string; items: AfcEntryItem[] }> {
  const targetDir = subPath && subPath.trim().length > 0
    ? (subPath.startsWith("/") ? subPath : `/${subPath}`)
    : api.defaultContainerRoot(scope)

  return api.withAppContainer(session, bundleId.trim(), scope, async afc => ({
    root: targetDir,
    items: await readAfcEntries(afc, targetDir),
  }))
}
