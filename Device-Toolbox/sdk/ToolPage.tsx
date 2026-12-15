import { actionStyle, pageBackdrop, pageBars } from "../pages/appearance";
import { tr } from "../core/i18n";
import { Button, NavigationStack, ProgressView, Text, VStack, ZStack, useEffect, useState, type VirtualNode } from "scripting"
import type { DeviceSession } from "rsd-sdk"
import { describeError } from "../core/debug"
import { SysmonPage } from "../pages/SysmonPage"
import { deviceHub } from "../kit/hub"
import { prepareSdk } from "./runtime"
import { sdkSession } from "./session"
import { AfcBrowserView } from "./views/AfcBrowserView"
import { HouseArrestView } from "./views/HouseArrestView"
import { AppListView } from "./views/AppListView"
import { BenchmarkView } from "./views/BenchmarkView"
import { CoreDeviceView } from "./views/CoreDeviceView"
import { DeveloperView } from "./views/DeveloperView"
import { DvtLabView } from "./views/DvtLabView"
import { LogsNotifyView } from "./views/LogsNotifyView"
import { PerformanceView } from "./views/PerformanceView"
import { ProfilesView } from "./views/ProfilesView"
import { SpringBoardView } from "./views/SpringBoardView"

function AppInstaller({ session }: { session: DeviceSession }) {
  const [bundle, setBundle] = useState("")
  return (
    <VStack spacing={0} sheet={{
      isPresented: !!bundle,
      onChanged: visible => { if (!visible) setBundle("") },
      content: <NavigationStack><HouseArrestView session={session} initialBundleId={bundle} /></NavigationStack>,
    }}>
      <AppListView session={session} onOpenContainer={setBundle} />
    </VStack>
  )
}

// Each pushed page gets an SDK lifetime. Pop closes its clients only, leaving
// the DeviceHub session, Loopback and other pages untouched.
function tool(title: () => string, Page: (props: { session: DeviceSession }) => VirtualNode) {
  return function ToolPage() {
    const [session, setSession] = useState<DeviceSession | null>(null)
    const [status, setStatus] = useState(() => tr("正在准备设备服务…"))
    const [error, setError] = useState("")
    const [attempt, setAttempt] = useState(0)
    useEffect(() => {
      let disposed = false
      let owned: DeviceSession | undefined
      let unsubscribe: (() => void) | undefined
      const report = (text: string) => { if (!disposed) setStatus(text) }
      async function connect() {
        await prepareSdk(report)
        if (disposed) return
        report(tr("正在连接 Loopback…"))
        const owner = await deviceHub.get(report)
        if (disposed) return
        if (deviceHub.current !== owner) throw new Error(tr("连接已变化，请重试。"))
        owned = sdkSession(owner)
        unsubscribe = deviceHub.subscribe(() => {
          if (deviceHub.current === owner || disposed) return
          unsubscribe?.()
          void owned?.close()
          setSession(null)
          setError(tr("连接已断开，请重试。"))
        })
        setSession(owned)
      }
      void connect().catch(reason => { if (!disposed) setError(describeError(reason)) })
      return () => {
        disposed = true
        unsubscribe?.()
        void owned?.close()
      }
    }, [attempt])

    if (session) return <Page session={session} />
    return (
      <ZStack
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        navigationTitle={title()}
        navigationBarTitleDisplayMode="inline"
        toolbarBackground={pageBars}
        toolbar={{ topBarTrailing: [] }}
      >
        {pageBackdrop()}
        <VStack spacing={12} padding={22}>
          {!error ? <ProgressView progressViewStyle="circular" /> : null}
          <Text foregroundStyle={error ? "systemRed" : "secondaryLabel"} multilineTextAlignment="center">
            {error || status}
          </Text>
          {error ? (
            <Button buttonStyle={actionStyle} title={tr("重试")} action={() => {
              setError("")
              setStatus(tr("正在准备设备服务…"))
              setAttempt(value => value + 1)
            }} />
          ) : null}
        </VStack>
      </ZStack>
    )
  }
}

export const ProcessPage = tool(() => tr("进程占用"), SysmonPage)
export const PerformancePage = tool(() => tr("实时性能"), PerformanceView)
export const FilesPage = tool(() => tr("AFC 文件管理"), AfcBrowserView)
export const ContainersPage = tool(() => tr("应用容器"), HouseArrestView)
export const InstallPage = tool(() => tr("应用安装与管理"), AppInstaller)
export const TransferPage = tool(() => tr("传输测速"), BenchmarkView)
export const CoreDevicePage = tool(() => "CoreDevice XPC", CoreDeviceView)
export const DeveloperPage = tool(() => tr("开发者工具"), DeveloperView)
export const InstrumentsPage = tool(() => tr("DVT 仪器箱"), DvtLabView)
export const LogPage = tool(() => tr("日志与通知"), LogsNotifyView)
export const ProfileManagerPage = tool(() => tr("描述文件管理"), ProfilesView)
export const SpringBoardPage = tool(() => tr("桌面与图标"), SpringBoardView)
