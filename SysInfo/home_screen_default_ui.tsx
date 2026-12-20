import { Text, useMemo } from "scripting"
import { Monitor } from "./monitor"
import { Dashboard } from "./ui/Dashboard"

export default function HomeScreenView() {
  const monitor = useMemo(() => (Device.isMac ? new Monitor() : undefined), [])
  if (!monitor) return <Text>SysInfo 需要在原生 Scripting for Mac 中运行。</Text>
  return <Dashboard monitor={monitor} homeTab />
}
