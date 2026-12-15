import { tr } from "../../core/i18n";
import { api } from "../runtime"
import { indexProcessApps } from "../../kit/processes"
import { sessionOwner } from "../session"
import type { PlistDict, DeviceSession, InstallProgress } from "rsd-sdk"
import { ensureAfcDir } from "./afc"
import { createLocalFileSource, preparePickedTestFile, removeTempTestFile } from "./benchmark"
import { asDict, asString } from "./service"

export type AppLookupScope = "User" | "System" | "Any"

export interface DetailedAppEntry {
  bundleId: string
  name: string
  version: string
  build: string
  applicationType: string
  signerIdentity: string
}

export interface AppInstallStage {
  phase: "prepare" | "upload" | "install" | "done"
  percent: number
  detail: string
}

interface InstallIpaOptions {
  pickedPath?: string
  packageName?: string
  bytes?: Uint8Array
  packageType?: string
  responseTimeoutMs?: number
  onProgress?: (progress: AppInstallStage) => void
}

const EXTENDED_ATTRIBUTES = [
  "CFBundleIdentifier",
  "CFBundleDisplayName",
  "CFBundleName",
  "CFBundleShortVersionString",
  "CFBundleVersion",
  "ApplicationType",
  "SignerIdentity",
]

const UPLOAD_EXCHANGE_TIMEOUT_MS = 180_000
const INSTALL_RESPONSE_TIMEOUT_MS = 180_000

function safeRemotePackageName(name: string): string {
  const cleaned = name.trim().replace(/[\\/]/g, "_")
  return cleaned || `app_${Date.now()}.ipa`
}

export function parseExtendedApps(result: PlistDict): DetailedAppEntry[] {
  const apps: DetailedAppEntry[] = []
  for (const [bundleId, raw] of Object.entries(result)) {
    const dict = asDict(raw)
    if (!dict) continue
    const name =
      asString(dict.CFBundleDisplayName) ??
      asString(dict.CFBundleName) ??
      bundleId
    apps.push({
      bundleId,
      name,
      version: asString(dict.CFBundleShortVersionString) ?? "-",
      build: asString(dict.CFBundleVersion) ?? "",
      applicationType: asString(dict.ApplicationType) ?? "User",
      signerIdentity: asString(dict.SignerIdentity) ?? "-",
    })
  }
  return apps.sort((a, b) => a.name.localeCompare(b.name))
}

async function lookup(session: DeviceSession, applicationType: AppLookupScope, returnAttributes: string[], bundleIds?: string[]) {
  const installer = await api.InstallationProxy.open(session, { label: "device-toolbox" })
  try {
    return await installer.lookup({ applicationType, returnAttributes, bundleIds })
  } finally {
    await installer.close()
  }
}

// Do not infer "User" from a missing ApplicationType for process actions.
export async function lookupUserApp(session: DeviceSession, id: string) {
  const result = await lookup(session, "User", [
    "CFBundleIdentifier", "CFBundleDisplayName", "CFBundleName", "CFBundleExecutable", "ApplicationType",
  ], [id])
  const app = result[id]
  if (app?.ApplicationType !== "User" || app.CFBundleIdentifier !== id) return null
  return {
    bundleId: id,
    name: asString(app.CFBundleDisplayName) || asString(app.CFBundleName) || id,
    executable: asString(app.CFBundleExecutable),
  }
}

export async function lookupApps(
  session: DeviceSession,
  scope: AppLookupScope = "User",
): Promise<DetailedAppEntry[]> {
  return parseExtendedApps(await lookup(session, scope, EXTENDED_ATTRIBUTES))
}

// Both performance pages share the same Loopback owner but have distinct SDK
// handles. Retain only the name index, never a page's service connection.
const processIndexes = new WeakMap<ReturnType<typeof sessionOwner>, {
  expires: number
  ids: ReturnType<typeof indexProcessApps>
}>()

export async function processAppIndex(session: DeviceSession) {
  const owner = sessionOwner(session)
  const cached = processIndexes.get(owner)
  if (cached && cached.expires > Date.now()) return cached.ids
  const apps = await lookup(session, "Any", ["CFBundleExecutable", "CFBundleName", "CFBundleDisplayName"])
  const ids = indexProcessApps(apps)
  if (ids.size) processIndexes.set(owner, { ids, expires: Date.now() + 60_000 })
  return ids
}

export async function installIpaPackage(
  session: DeviceSession,
  options: InstallIpaOptions,
): Promise<{ remotePath: string; packageName: string; byteLength: number }> {
  const report = (phase: AppInstallStage["phase"], percent: number, detail: string) => {
    options.onProgress?.({ phase, percent, detail })
  }

  // A disconnect after submission can leave installd reading the package.
  // Only remove our own upload before submission or after confirmed success.
  let cleanupPath: string | undefined
  let preparedTempPath: string | null = null
  let packageName = options.packageName?.trim() || "package.ipa"
  let totalBytes = options.bytes?.length ?? 0

  try {
    if (!options.bytes) {
      if (!options.pickedPath) {
        throw new Error(tr("请选择要安装的 .ipa 或应用包。"))
      }
      report("prepare", 5, tr("正在准备本地安装包…"))
      const prepared = await preparePickedTestFile(options.pickedPath)
      preparedTempPath = prepared.tempPath
      packageName = options.packageName?.trim() || prepared.name
      totalBytes = prepared.byteLength
    } else if (totalBytes <= 0) {
      throw new Error(tr("安装包内容为空。"))
    }

    const safeName = safeRemotePackageName(packageName)
    const remotePath = api.stagingPath(`toolbox_${crypto.randomUUID()}_${safeName}`)

    report("upload", 10, tr("正在上传 {0} 到设备暂存区…", safeName))
    const afc = await api.AfcClient.open(session, { label: "device-toolbox", ioTimeoutMs: UPLOAD_EXCHANGE_TIMEOUT_MS })
    try {
      await ensureAfcDir(afc, "/PublicStaging")
      cleanupPath = remotePath
      if (options.bytes) {
        await afc.uploadBytes(remotePath, options.bytes, {
          writeWindow: api.AFC_WRITE_WINDOW,
          onProgress(sent, total) {
            const ratio = total > 0 ? sent / total : 1
            report("upload", 10 + Math.round(ratio * 50), tr("已上传 {0}%", Math.round(ratio * 100)))
          },
        })
      } else if (preparedTempPath) {
        const source = createLocalFileSource(preparedTempPath, totalBytes, safeName)
        const handle = await afc.open(remotePath, api.AFC_MODE.WrOnly)
        try {
          let uploaded = 0
          await afc.writePipelinedChunks(
            handle,
            async (chunkSize, consume) => {
              await source.readChunksWithData(chunkSize, async chunk => {
                await consume(chunk)
                uploaded += chunk.length
                const ratio = totalBytes > 0 ? uploaded / totalBytes : 1
                report("upload", 10 + Math.round(ratio * 50), tr("已上传 {0}%", Math.round(ratio * 100)))
              })
            },
            api.AFC_WRITE_WINDOW,
            UPLOAD_EXCHANGE_TIMEOUT_MS,
          )
        } finally {
          await afc.closeHandle(handle)
        }
      }
    } finally {
      await afc.close()
    }

    report("install", 62, tr("已送交系统 installd 安装…"))
    const installer = await api.InstallationProxy.open(session, { label: "device-toolbox" })
    try {
      cleanupPath = undefined
      await installer.install(remotePath, {
        packageType: options.packageType ?? "Developer",
        responseTimeoutMs: options.responseTimeoutMs ?? INSTALL_RESPONSE_TIMEOUT_MS,
        onProgress(progress: InstallProgress) {
          const pct = progress.percent ?? 0
          const scaled = 62 + Math.round(Math.max(0, Math.min(100, pct)) * 0.36)
          report("install", scaled, `${progress.status}${progress.percent !== null ? ` (${progress.percent}%)` : ""}`)
        },
      })
      cleanupPath = remotePath
    } finally {
      await installer.close()
    }

    report("done", 100, tr("已安装 {0}", safeName))
    return { remotePath, packageName: safeName, byteLength: totalBytes }
  } finally {
    await removeTempTestFile(preparedTempPath)
    if (cleanupPath) {
      try {
        const afc = await api.AfcClient.open(session, { label: "device-toolbox-cleanup", ioTimeoutMs: 5000 })
        try { await afc.removePath(cleanupPath) } finally { await afc.close() }
      } catch { /* The installer may already have removed it or the session may have ended. */ }
    }
  }
}

export async function uninstallAppById(
  session: DeviceSession,
  bundleId: string,
  onProgress?: (progress: InstallProgress) => void,
): Promise<void> {
  const trimmed = bundleId.trim()
  if (!trimmed) throw new Error(tr("Bundle ID 不能为空。"))
  const installer = await api.InstallationProxy.open(session, { label: "device-toolbox" })
  try {
    await installer.uninstall(trimmed, { onProgress })
  } finally {
    await installer.close()
  }
}
