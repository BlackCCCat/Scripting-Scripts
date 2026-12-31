import { Script } from "scripting"

type Capability = Awaited<ReturnType<typeof Script.requestAccess>>[number]

const [major, minor] = Device.isMac ? Device.appVersion.split(".").map(Number) : []
export const isScripting33OrLater = major > 3 || (major === 3 && minor >= 3)

export function requestMacAccess(reasons: Partial<Record<Capability, string>>) {
  // Scripting for Mac 3.3 改为逐项说明权限用途，旧版只接受权限名数组。
  const options = isScripting33OrLater ? reasons : Object.keys(reasons)
  return Script.requestAccess(options as Parameters<typeof Script.requestAccess>[0])
}
