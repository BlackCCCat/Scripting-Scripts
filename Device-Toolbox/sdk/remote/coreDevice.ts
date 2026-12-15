import { tr } from "../../core/i18n";
import { api } from "../runtime"
import type { DeviceSession } from "rsd-sdk"
import { formatValue } from "./service"

export interface CoreDeviceOverview {
  hasAppService: boolean
  hasDeviceInfo: boolean
  deviceRows: Array<{ key: string; value: string }>
  lockRows: Array<{ key: string; value: string }>
  warnings: string[]
}

export interface CoreDeviceAppItem {
  bundleIdentifier: string
  name: string
  version: string
}

export interface CoreDeviceProcessItem {
  pid: number
  executableName: string
}

export interface CoreDevicePingResult {
  serviceName: string
  rttMs: number
}

function recordToRows(record: Record<string, unknown> | null): Array<{ key: string; value: string }> {
  if (!record) return []
  return Object.entries(record)
    .map(([key, value]) => ({ key, value: formatValue(value as never) }))
}

export async function readCoreDeviceOverview(session: DeviceSession): Promise<CoreDeviceOverview> {
  const appSvcMeta = session.handshake.services.get(api.SERVICES.coreDeviceAppService)
  const infoMeta = session.handshake.services.get(api.SERVICES.coreDeviceInfo)
  const warnings: string[] = []
  let deviceRows: Array<{ key: string; value: string }> = []
  let lockRows: Array<{ key: string; value: string }> = []

  if (infoMeta) {
    const infoSvc = await api.CoreDeviceInfoService.open(session)
    try {
      try {
        deviceRows = recordToRows(await infoSvc.getDeviceInfo())
      } catch (error) {
        warnings.push(`getDeviceInfo: ${error instanceof Error ? error.message : String(error)}`)
      }
      try {
        // The diagnostics page reports failures for this check only.
        await infoSvc.getDisplayInfo()
      } catch (error) {
        warnings.push(`getDisplayInfo: ${error instanceof Error ? error.message : String(error)}`)
      }
      try {
        lockRows = recordToRows(await infoSvc.getLockState())
      } catch (error) {
        warnings.push(`getLockState: ${error instanceof Error ? error.message : String(error)}`)
      }
    } finally {
      await infoSvc.close()
    }
  }

  return {
    hasAppService: Boolean(appSvcMeta),
    hasDeviceInfo: Boolean(infoMeta),
    deviceRows,
    lockRows,
    warnings,
  }
}

export async function listCoreDeviceApps(session: DeviceSession): Promise<{
  mode: "streamapplist" | "listapps"
  apps: CoreDeviceAppItem[]
}> {
  const options = {
    includeAppClips: false, includeDefaultApps: false, includeInternalApps: false, includeHiddenApps: false,
  }
  // Loopback supplies no feature flags. Probe only the read-only listing API.
  const read = async (stream: boolean) => {
    const client = await api.CoreDeviceAppService.open(session)
    try {
      if (!stream) return await client.listApps(options)
      const rows = []
      for await (const item of client.streamApps(options)) rows.push(item)
      return rows
    } finally {
      await client.close()
    }
  }
  let mode: "listapps" | "streamapplist" = "listapps"
  let raw
  try {
    raw = await read(false)
  } catch (error) {
    if (!/unsupported|not supported|not found|unavailable|unknown feature|not implemented/i.test(String(error))) throw error
    mode = "streamapplist"
    raw = await read(true)
  }
  const apps = raw
    .map(entry => ({
      bundleIdentifier: typeof entry.bundleIdentifier === "string" ? entry.bundleIdentifier : "",
      name: typeof entry.name === "string" ? entry.name : (typeof entry.bundleIdentifier === "string" ? entry.bundleIdentifier : ""),
      version: typeof entry.bundleVersion === "string" ? entry.bundleVersion : "",
    }))
    .filter(item => item.bundleIdentifier.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name, "zh-CN"))
  return { mode, apps }
}

export async function listCoreDeviceProcesses(session: DeviceSession): Promise<CoreDeviceProcessItem[]> {
  const appSvc = await api.CoreDeviceAppService.open(session)
  try {
    const tokens = await appSvc.listProcesses()
    return tokens
      .map(token => {
        const pid = typeof token.processIdentifier === "number"
          ? token.processIdentifier
          : Number(token.processIdentifier ?? 0)
        const url = token.executableURL && typeof token.executableURL === "object"
          ? (token.executableURL as Record<string, unknown>).relative
          : undefined
        return {
          pid,
          executableName: typeof url === "string" ? url : `PID ${pid}`,
        }
      })
      .filter(item => item.pid > 0)
      .sort((a, b) => b.pid - a.pid)
  } finally {
    await appSvc.close()
  }
}

export async function launchCoreDeviceApp(session: DeviceSession, bundleId: string): Promise<void> {
  const cleanId = bundleId.trim()
  if (!cleanId) throw new Error(tr("请输入有效的 Bundle ID。"))
  const appSvc = await api.CoreDeviceAppService.open(session)
  try {
    await appSvc.launchApplication(cleanId)
  } finally {
    await appSvc.close()
  }
}

export async function terminateCoreDeviceProcess(session: DeviceSession, pid: number): Promise<void> {
  const appSvc = await api.CoreDeviceAppService.open(session)
  try {
    await appSvc.terminateProcess(pid)
  } finally {
    await appSvc.close()
  }
}

export async function pingCoreDeviceXpc(
  session: DeviceSession,
  serviceName: string = api.SERVICES.coreDeviceAppService,
): Promise<CoreDevicePingResult> {
  const started = Date.now()
  const client = await api.RemoteXpcClient.open(session, serviceName)
  try {
    await client.ping(5000)
    return {
      serviceName,
      rttMs: Date.now() - started,
    }
  } finally {
    await client.close()
  }
}
