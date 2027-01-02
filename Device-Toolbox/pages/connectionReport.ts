import { Script } from "scripting"
import { tr } from "../core/i18n"
import { deviceHub } from "../kit/hub"
import { formatBytes } from "../kit/services"

// Only inspect the current session. A report must not open Loopback, re-pair or change VPN state.
export async function connectionReport(): Promise<string> {
  const rows: string[] = []
  const unavailable = tr("不可用")
  const vpn = typeof VPN === "undefined" ? undefined : VPN
  const status = await vpn?.getState?.().catch(() => null)
  rows.push(`Scripting VPN · ${status?.status ?? unavailable}`)
  if (vpn?.localDevVPN?.getState) {
    try {
      const access = await Script.requestAccess({
        localDevVPN: tr("读取本机开发 VPN 的当前状态，生成连接诊断报告。"),
      })
      if (!access.includes("localDevVPN")) throw new Error()
      const local = await vpn.localDevVPN.getState()
      const addresses = local.effectiveAddresses.length ? local.effectiveAddresses : local.resolvedAddresses
      rows.push(tr("本机回环 · {0}", local.effectiveStatus))
      if (addresses.length) rows.push(tr("回环地址 · {0}", addresses.join(", ")))
    } catch {
      rows.push(tr("本机回环 · {0}", unavailable))
    }
  }
  const session = deviceHub.current
  const snapshot = await session?.connectionState().catch(() => null)
  const state = snapshot?.state
  rows.push("", "Loopback")
  if (!session || session !== deviceHub.current || !state || state.state !== "open") {
    rows.push(session ? tr("连接状态不可用") : tr("工具箱未连接"))
    return rows.join("\n")
  }
  rows.push(tr("RSD 服务 · {0}", session.services.size))
  if (state.serverAddress && state.rsdPort) rows.push(`RSD · [${state.serverAddress}]:${state.rsdPort}`)
  const native = snapshot.native
  if (native?.mtu) {
    rows.push(`MTU · ${native.mtu}`, tr("活动连接 · {0}", native.connectionCount),
      tr("接收缓冲 · {0}", formatBytes(native.bufferedReceiveBytes)),
      tr("发送缓冲 · {0}", formatBytes(native.bufferedWriteBytes)))
  }
  return rows.join("\n")
}
