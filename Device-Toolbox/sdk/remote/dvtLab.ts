import { tr } from "../../core/i18n";
import { api } from "../runtime"
import type { DeviceSession } from "rsd-sdk"
import { formatValue } from "./service"

export interface DvtScreenshotResult {
  bytes: Uint8Array
  durationMs: number
}

export interface DvtProcessItem {
  pid: number
  name: string
  realAppName: string
  isApplication: boolean
}

export interface DiagnosticsExtrasSnapshot {
  wifiRows: Array<{ key: string; value: string }>
  gasGaugeRows: Array<{ key: string; value: string }>
  mobileGestaltRows: Array<{ key: string; value: string }>
  mobileGestaltNote: string | null
}

export async function captureDeviceScreenshot(session: DeviceSession): Promise<DvtScreenshotResult> {
  const started = Date.now()
  const dvt = await api.DvtClient.open(session)
  try {
    const shot = await dvt.screenshot()
    const bytes = await shot.takeScreenshot(20_000)
    return { bytes, durationMs: Date.now() - started }
  } finally {
    await dvt.close()
  }
}

export async function applySimulatedLocation(
  session: DeviceSession,
  latitude: number,
  longitude: number,
): Promise<void> {
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    throw new Error(tr("纬度必须在 -90 到 90 之间。"))
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new Error(tr("经度必须在 -180 到 180 之间。"))
  }
  const dvt = await api.DvtClient.open(session)
  try {
    const loc = await dvt.locationSimulation()
    await loc.setLocation(latitude, longitude)
  } finally {
    await dvt.close()
  }
}

export async function resetSimulatedLocation(session: DeviceSession): Promise<void> {
  const dvt = await api.DvtClient.open(session)
  try {
    const loc = await dvt.locationSimulation()
    await loc.clearLocation()
  } finally {
    await dvt.close()
  }
}

export async function listDvtProcesses(session: DeviceSession): Promise<DvtProcessItem[]> {
  const dvt = await api.DvtClient.open(session)
  try {
    const info = await dvt.deviceInfo()
    const raw = await info.runningProcesses()
    return raw
      .map(item => ({
        pid: typeof item.pid === "number" ? item.pid : Number(item.pid ?? 0),
        name: typeof item.name === "string" ? item.name : "",
        realAppName: typeof item.realAppName === "string" ? item.realAppName : "",
        isApplication: item.isApplication === true,
      }))
      .filter(item => item.pid > 0)
      .sort((a, b) => Number(b.isApplication) - Number(a.isApplication) || a.pid - b.pid)
  } finally {
    await dvt.close()
  }
}

export async function launchDvtApp(session: DeviceSession, bundleId: string): Promise<number> {
  const cleanId = bundleId.trim()
  if (!cleanId) throw new Error(tr("请输入有效的 Bundle ID。"))
  const dvt = await api.DvtClient.open(session)
  try {
    const pc = await dvt.processControl()
    return await pc.launch(cleanId)
  } finally {
    await dvt.close()
  }
}

export async function killDvtProcess(session: DeviceSession, pid: number): Promise<void> {
  const dvt = await api.DvtClient.open(session)
  try {
    const pc = await dvt.processControl()
    await pc.kill(pid)
  } finally {
    await dvt.close()
  }
}

function toRows(record: Record<string, unknown> | null): Array<{ key: string; value: string }> {
  if (!record) return []
  return Object.entries(record)
    .map(([key, value]) => ({ key, value: formatValue(value as never) }))
}

export async function readDiagnosticsExtras(session: DeviceSession): Promise<DiagnosticsExtrasSnapshot> {
  const client = await api.DiagnosticsRelayClient.open(session, { label: "device-toolbox" })
  try {
    const wifi = await client.getWifiRegistry().catch(() => null)
    const gasGauge = await client.info("GasGauge").catch(() => null)
    let mobileGestaltRows: Array<{ key: string; value: string }> = []
    let mobileGestaltNote: string | null = null
    try {
      const mg = await client.mobileGestalt(["ProductType", "HWModelStr", "DeviceName"])
      mobileGestaltRows = toRows(mg)
    } catch (error) {
      mobileGestaltNote = error instanceof Error ? error.message : String(error)
    }
    return {
      wifiRows: toRows(wifi),
      gasGaugeRows: toRows(gasGauge),
      mobileGestaltRows,
      mobileGestaltNote,
    }
  } finally {
    await client.close()
  }
}

export async function runDevicePowerAction(
  session: DeviceSession,
  action: "sleep" | "restart",
): Promise<void> {
  const client = await api.DiagnosticsRelayClient.open(session, { label: "device-toolbox" })
  try {
    if (action === "sleep") await client.sleep({ waitForDisconnect: false })
    else await client.restart()
  } finally {
    await client.close()
  }
}
