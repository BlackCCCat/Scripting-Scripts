import { Inventory, Sample, parseProcesses, parseVolumes } from "../metrics"

export const accessDenied = (error: unknown) =>
  (error as { code?: string })?.code === "SCRIPT_API_ACCESS_DENIED" ||
  String(error).includes("SCRIPT_API_ACCESS_DENIED")

export async function shell(command: string, timeout = 5, env: Record<string, string> = {}) {
  const result = await Shell.run(command, { timeout, env: { LC_ALL: "C", ...env } })
  if (result.exitCode !== 0) throw new Error(result.timedOut ? "读取超时" : result.output.trim().slice(-140))
  return result.output.trim()
}

// Avoid invoking the macOS Python launcher on machines without developer tools.
export async function runtime() {
  const output = await shell(
    "if /usr/bin/xcode-select -p >/dev/null 2>&1 && [ -x /usr/bin/python3 ]; then echo system; else echo bundled; fi",
  )
  return output === "system" ? "system" : "bundled"
}
export type Runtime = Awaited<ReturnType<typeof runtime>>

export async function probe<T extends Sample | Inventory>(
  mode: Runtime,
  name: "sample" | "inventory",
  screen = false,
): Promise<T> {
  const path = "collectors/" + name + ".py"
  const env = { SYSINFO_MAJOR: Device.systemVersion.split(".")[0], SYSINFO_SCREEN: screen ? "1" : "0" }
  if (mode === "system") {
    const output = await shell("/usr/bin/python3 -B -E -s " + path, name === "sample" ? 8 : 20, env)
    return JSON.parse(output)
  }
  const result = await Python.runFile(path, { env })
  if (result.exitCode !== 0) throw new Error(result.output.trim().slice(-140))
  return JSON.parse(result.output.trim())
}

export async function machineIcon() {
  const encoded = await shell("/usr/bin/osascript -l JavaScript collectors/icon.jxa")
  return UIImage.fromBase64String(encoded) ?? undefined
}

export async function processes() {
  const rows = parseProcesses(await shell("/bin/ps -A -o pid=,pcpu=,rss=,ucomm="))
  if (!rows.count) throw new Error("进程列表不可用")
  return rows
}

export async function volumes() {
  const rows = parseVolumes(await shell("/bin/df -k -l"))
  if (!rows.length) throw new Error("未找到本地卷")
  return rows
}

export async function supply() {
  const text = await shell("/usr/bin/pmset -g batt")
  const duration = text.match(/(\d+:\d+) remaining/)
  return {
    ac: text.includes("'AC Power'"),
    charging: /; charging;/i.test(text),
    remaining: duration?.[1],
    full: text.includes("; charged;"),
  }
}
