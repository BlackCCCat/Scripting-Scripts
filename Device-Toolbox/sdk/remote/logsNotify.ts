import { tr } from "../../core/i18n";
import { api } from "../runtime"
import type { DeviceSession, NotificationEvent } from "rsd-sdk"

export interface CrashReportEntry {
  name: string
  path: string
  size: number
  isDir: boolean
}

export async function streamSyslog(
  session: DeviceSession,
  options: { signal: AbortSignal; onLine: (line: string) => void },
): Promise<void> {
  if (options.signal.aborted) return
  const client = await api.SyslogRelayClient.open(session, { label: "device-toolbox", signal: options.signal })
  try {
    for await (const line of client.lines({ signal: options.signal })) {
      if (options.signal.aborted) return
      options.onLine(line)
    }
  } finally {
    await client.close().catch(() => undefined)
  }
}

export async function flushAndListCrashReports(
  session: DeviceSession,
  flushFirst = true,
): Promise<CrashReportEntry[]> {
  if (flushFirst) {
    await api.flushCrashReports(session, { label: "device-toolbox" })
  }
  const client = await api.CrashReportClient.open(session, { label: "device-toolbox" })
  try {
    const names = await client.list("/")
    const entries: CrashReportEntry[] = []
    for (const name of names) {
      const cleanName = name.replace(/^\/+/, "")
      const path = api.joinRemote("/", cleanName)
      try {
        const info = await client.info(path)
        entries.push({
          name: cleanName,
          path,
          size: info.size,
          isDir: info.kind === "S_IFDIR",
        })
      } catch {
        entries.push({ name: cleanName, path, size: 0, isDir: false })
      }
    }
    return entries.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
      return b.name.localeCompare(a.name)
    })
  } finally {
    await client.close()
  }
}

export async function readCrashReportContent(session: DeviceSession, path: string): Promise<string> {
  const client = await api.CrashReportClient.open(session, { label: "device-toolbox" })
  try {
    return await client.readReportText(path, 4 * 1024 * 1024)
  } finally {
    await client.close()
  }
}

export async function deleteCrashReport(session: DeviceSession, path: string, isDir = false): Promise<void> {
  const client = await api.CrashReportClient.open(session, { label: "device-toolbox" })
  try {
    if (isDir) await client.removeTree(path)
    else await client.remove(path)
  } finally {
    await client.close()
  }
}

export async function postDarwinNotification(session: DeviceSession, name: string): Promise<void> {
  const clean = name.trim()
  if (!clean) throw new Error(tr("请输入通知名称。"))
  const np = await api.NotificationProxyClient.open(session, { label: "device-toolbox" })
  try {
    await np.post(clean)
  } finally {
    await np.close()
  }
}

export async function observeDarwinNotifications(
  session: DeviceSession,
  names: string[],
  options: { signal: AbortSignal; onEvent: (event: NotificationEvent) => void },
): Promise<void> {
  const cleanNames = names.map(item => item.trim()).filter(Boolean)
  if (cleanNames.length === 0) throw new Error(tr("请至少填写一个通知名称。"))
  if (options.signal.aborted) return

  const np = await api.NotificationProxyClient.open(session, { label: "device-toolbox", signal: options.signal })
  const onAbort = () => {
    void np.close().catch(() => undefined)
  }
  options.signal.addEventListener("abort", onAbort)

  try {
    await np.observeMany(cleanNames)
    for await (const event of np.events({ signal: options.signal })) {
      if (options.signal.aborted) return
      options.onEvent(event)
    }
  } finally {
    options.signal.removeEventListener("abort", onAbort)
    await np.close().catch(() => undefined)
  }
}
