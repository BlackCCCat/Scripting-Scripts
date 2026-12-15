import { tr } from "../core/i18n";
import { Script } from "scripting"
import { delay } from "../core/stream"

declare const require: (name: string) => typeof import("rsd-sdk")

// Keep the dashboard and non-SDK tools usable on a fresh install, including Home.
export let api: typeof import("rsd-sdk")
let preparing: Promise<void> | undefined

function load() {
  try {
    const candidate = require("rsd-sdk")
    if (!candidate.DeviceSession || !candidate.DvtClient?.prototype.sysmonTap || !candidate.AfcClient) return false
    api = candidate
    return true
  } catch { return false }
}

async function install() {
  if (typeof Shell === "undefined" || !Shell.run) throw new Error(tr("当前 Scripting 不支持通过 npm 安装 rsd-sdk。"))
  const result = await Shell.run("npm install rsd-sdk@0.1.3", {
    cwd: Script.directory,
    timeout: 65,
    env: { npm_config_save_exact: "true", npm_config_ignore_scripts: "true", npm_config_audit: "false", npm_config_fund: "false" },
  }).catch(error => {
    if (error?.code === "SCRIPT_API_ACCESS_DENIED") {
      throw new Error(tr("请允许设备工具箱执行 Shell 命令，以便安装 rsd-sdk。"))
    }
    throw error
  })
  if (result.cancelled) throw new Error(tr("安装已取消"))
  if (result.timedOut) throw new Error(tr("安装超时，请检查网络后重试。"))
  if (result.exitCode !== 0) {
    const code = result.output.match(/npm (?:ERR!|error) code ([\w.-]+)/i)?.[1] ?? result.exitCode
    throw new Error(tr("rsd-sdk 安装失败（{0}）", code))
  }
  for (const wait of [0, 250, 750]) {
    if (wait) await delay(wait)
    if (load()) return
  }
  throw new Error(tr("安装完成后未能加载 rsd-sdk，请重试。"))
}

export async function prepareSdk(status: (value: string) => void) {
  if (api || load()) return
  status(tr("正在安装 rsd-sdk…"))
  preparing ??= install().finally(() => { preparing = undefined })
  await preparing
}
