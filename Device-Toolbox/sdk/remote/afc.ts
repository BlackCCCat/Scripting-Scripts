import { tr } from "../../core/i18n";
import { api } from "../runtime"
import type { AfcClient, DeviceSession } from "rsd-sdk"

export interface AfcEntryItem {
  name: string
  path: string
  size: number
  isDir: boolean
}

export interface AfcSelfCheckResult {
  remotePath: string
  bytes: number
  durationMs: number
}

/** Ensures a staging/target AFC directory exists without failing when it already exists. */
export async function ensureAfcDir(afc: AfcClient, remoteDir: string): Promise<void> {
  try {
    await afc.makeDir(remoteDir)
  } catch (error) {
    if (error instanceof api.AfcError && error.code === api.AFC_ERROR.ObjectExists) return
    if (await afc.exists(remoteDir)) return
    throw error
  }
}

/** Lists and sorts entries inside an already-opened AFC directory (directories first). */
export async function readAfcEntries(afc: AfcClient, dirPath: string): Promise<AfcEntryItem[]> {
  const names = await afc.listDir(dirPath)
  const items: AfcEntryItem[] = []
  for (const name of names) {
    if (name === "." || name === "..") continue
    const cleanName = name.replace(/^\/+/, "")
    const fullPath = api.joinRemote(dirPath, cleanName)
    try {
      const info = await afc.info(fullPath)
      items.push({
        name,
        path: fullPath,
        size: info.size,
        isDir: info.kind === "S_IFDIR",
      })
    } catch {
      items.push({ name, path: fullPath, size: 0, isDir: false })
    }
  }
  return items.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
    return a.name.localeCompare(b.name)
  })
}

export async function listAfcDirectory(session: DeviceSession, dirPath: string): Promise<AfcEntryItem[]> {
  const normalized = dirPath.startsWith("/") ? dirPath : `/${dirPath}`
  const afc = await api.AfcClient.open(session, { label: "device-toolbox-afc" })
  try {
    return await readAfcEntries(afc, normalized)
  } finally {
    await afc.close()
  }
}

export async function runAfcSelfCheck(session: DeviceSession): Promise<AfcSelfCheckResult> {
  const started = Date.now()
  const remotePath = `/PublicStaging/toolbox_${crypto.randomUUID()}.txt`
  const payload = new TextEncoder().encode(`rsd-sdk@0.1.3 afc self-check ${started}`)
  const afc = await api.AfcClient.open(session, { label: "device-toolbox-afc-check" })
  try {
    await ensureAfcDir(afc, "/PublicStaging")
    await afc.uploadBytes(remotePath, payload)
    await afc.info(remotePath)
    const back = await afc.downloadBytes(remotePath)
    if (back.length !== payload.length) {
      throw new Error(tr("回读长度不一致：期望 {0} B，实际 {1} B", payload.length, back.length))
    }
    for (let i = 0; i < payload.length; i += 1) {
      if (back[i] !== payload[i]) throw new Error(tr("第 {0} 字节校验不一致", i))
    }
    return {
      remotePath,
      bytes: payload.length,
      durationMs: Date.now() - started,
    }
  } finally {
    await afc.removePath(remotePath).catch(() => undefined)
    await afc.close()
  }
}
