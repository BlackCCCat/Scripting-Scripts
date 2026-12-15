import { tr } from "../core/i18n";
import type { DeviceSession as SdkSession, RsdService, Tunnel } from "rsd-sdk"
import type { DeviceSession } from "../kit/session"
import { MAX_CHUNK } from "../core/stream"
import { api } from "./runtime"

const owners = new WeakMap<SdkSession, DeviceSession>()

export function sessionOwner(session: SdkSession) {
  const owner = owners.get(session)
  if (!owner) throw new Error(tr("连接已变化，请重试。"))
  return owner
}

// Loopback publishes names and ports only. All service traffic stays on its
// existing tunnel. Never call connectDevice, discoverServices or releaseTunnel.
export function sdkSession(owner: DeviceSession) {
  const services = new Map<string, RsdService>()
  const names = new Map<number, string>()
  for (const [name, port] of owner.services) {
    names.set(port, name)
    services.set(name, { name, port, features: [], entitlement: "", serviceVersion: 0, usesRemoteXpc: false })
  }
  const tunnel: Tunnel = {
    async connect({ port, signal }) {
      const name = names.get(port)
      if (!name) throw new Error(tr("服务不在 Loopback 的服务表中。"))
      const stream = await owner.borrowStream(name, signal)
      return {
        read: (maximum = MAX_CHUNK) => stream.read(maximum),
        write: bytes => stream.write(bytes),
        close: stream.close,
      }
    },
    async getState() { throw new Error(tr("隧道状态由 Loopback 管理。")) },
    // The SDK closes its service streams first. The shared tunnel belongs to Loopback.
    close() {},
  }
  const session = new api.DeviceSession(
    { services, messagingProtocolVersion: 0, properties: {}, uuid: "", unreadable: [] },
    tunnel, { ...api.DEFAULT_LIMITS, maxBufferedBytes: 8 * 1024 * 1024 }, 60_000,
  )
  owners.set(session, owner)
  return session
}
