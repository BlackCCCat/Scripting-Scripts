import { tr } from "../../core/i18n";
import { api } from "../runtime"
import type { InterfaceOrientation, DeviceSession } from "rsd-sdk"
import { formatValue } from "./service"

export interface SpringBoardOverview {
  orientationLabel: string
  iconPages: number
  metrics: Array<{ key: string; value: string }>
}

function orientationName(orientation: InterfaceOrientation) {
  switch (orientation) {
    case api.INTERFACE_ORIENTATION.Portrait: return tr("竖屏 (Portrait)")
    case api.INTERFACE_ORIENTATION.PortraitUpsideDown: return tr("倒置竖屏 (UpsideDown)")
    case api.INTERFACE_ORIENTATION.Landscape: return tr("横屏向右 (Landscape)")
    case api.INTERFACE_ORIENTATION.LandscapeHomeToLeft: return tr("横屏向左 (HomeToLeft)")
    default: return tr("未知 ({0})", orientation)
  }
}

export async function readSpringBoardOverview(session: DeviceSession): Promise<SpringBoardOverview> {
  const sb = await api.SpringBoardClient.open(session, { label: "device-toolbox" })
  try {
    const orientation = await sb.getInterfaceOrientation()
    let iconPages = 0
    try {
      const iconState = await sb.getIconState("2")
      iconPages = Array.isArray(iconState) ? iconState.length : 0
    } catch {
      iconPages = 0
    }
    const metrics: Array<{ key: string; value: string }> = []
    try {
      const rawMetrics = await sb.getHomeScreenIconMetrics()
      for (const [key, val] of Object.entries(rawMetrics)) {
        metrics.push({ key, value: formatValue(val) })
      }
    } catch {
      // Optional on some iOS versions
    }
    return {
      orientationLabel: orientationName(orientation),
      iconPages,
      metrics,
    }
  } finally {
    await sb.close()
  }
}

export async function fetchAppIconPng(session: DeviceSession, bundleId: string): Promise<Uint8Array | null> {
  const cleanId = bundleId.trim()
  if (!cleanId) throw new Error(tr("请输入有效的 Bundle ID。"))
  const sb = await api.SpringBoardClient.open(session, { label: "device-toolbox" })
  try {
    return await sb.getIconPNGData(cleanId)
  } finally {
    await sb.close()
  }
}

export async function fetchWallpaperPreview(
  session: DeviceSession,
  target: "homescreen" | "lockscreen" = "homescreen",
): Promise<Uint8Array> {
  const sb = await api.SpringBoardClient.open(session, { label: "device-toolbox" })
  try {
    return await sb.getWallpaperPreviewImage(target)
  } finally {
    await sb.close()
  }
}

// Share one SpringBoard connection across the visible uncached rows in each batch.
export async function fetchAppIcons(
  session: DeviceSession, ids: string[], cancelled: () => boolean,
  onBatch: (batch: Map<string, Uint8Array>) => void,
) {
  const icons = new Map<string, Uint8Array>()
  if (cancelled()) return icons
  const sb = await api.SpringBoardClient.open(session, { label: "device-toolbox" })
  try {
    let batch = new Map<string, Uint8Array>()
    for (const id of ids) {
      if (cancelled()) break
      const bytes = await sb.getIconPNGData(id).catch(() => null)
      if (!bytes?.length) continue
      icons.set(id, bytes)
      batch.set(id, bytes)
      if (batch.size === 4) {
        onBatch(batch)
        batch = new Map()
      }
    }
    return icons
  } finally {
    await sb.close()
  }
}
