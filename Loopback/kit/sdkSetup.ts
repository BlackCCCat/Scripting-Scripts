import { Script } from "scripting"
import { tx } from "../core/i18n"
import { debugLog, describeError } from "../core/debug"
import { delay } from "../core/stream"
import { unsupportedMessage } from "./apiSupport"
import { probeSdk } from "./sdkRuntime"

export const sdkPackage = "rsd-sdk@0.1.3"
type Setup = { stage: "idle" | "installing" | "verifying" | "ready" | "failed"; error?: string }
let state: Setup = { stage: "idle" }
let pending: Promise<void> | undefined
const listeners = new Set<() => void>()

export function subscribeSdk(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function sdkSetup() { return state }
export function sdkBusy() { return state.stage === "installing" || state.stage === "verifying" }

function report(stage: Setup["stage"], error?: string) {
  state = { stage, error }
  debugLog("npm", sdkPackage, stage, error ?? "")
  for (const listener of listeners) listener()
}

async function prepare() {
  const issues = probeSdk(true)
  if (!issues.length) return
  if (issues[0] !== "rsd-sdk" || typeof Shell === "undefined" || typeof Shell.run !== "function") {
    throw new Error(unsupportedMessage(issues))
  }
  report("installing")
  const result = await Shell.run("npm install " + sdkPackage, {
    cwd: Script.directory, timeout: 65,
    env: { npm_config_save_exact: "true", npm_config_ignore_scripts: "true", npm_config_audit: "false", npm_config_fund: "false" },
  })
  if (result.cancelled) throw new Error(tx("已取消 npm 安装", "npm install cancelled"))
  if (result.timedOut) throw new Error(tx("npm 安装超时，请检查网络后重试。", "npm install timed out. Check your connection and retry."))
  if (result.exitCode !== 0) {
    if (result.exitCode === 127 || /npm: (?:command )?not found|command not found: npm/i.test(result.output)) {
      throw new Error(tx("当前 Scripting 的 Shell.run 无法执行 npm。", "This Scripting build cannot run npm via Shell.run."))
    }
    const code = result.output.match(/npm (?:ERR!|error) code ([\w.-]+)/i)?.[1]
    throw new Error(tx("npm 安装失败", "npm install failed") + " (" + (code || result.exitCode) + ")")
  }
  report("verifying")
  // The host may publish the updated project dependencies after the command returns.
  for (const wait of [0, 250, 750]) {
    if (wait) await delay(wait)
    const missing = probeSdk(true)
    if (!missing.length) return
    if (missing[0] !== "rsd-sdk") throw new Error(unsupportedMessage(missing))
  }
  throw new Error(tx("npm 已完成安装，但当前脚本仍无法加载 rsd-sdk。", "npm finished, but this script could not load rsd-sdk."))
}

// The home page, compatibility checks and a cold ScriptSession request can
// reach this point together. They must share one installation and verification.
export function checkSdk(): Promise<void> {
  if (pending) return pending
  if (state.stage === "ready") return Promise.resolve()
  pending = Promise.resolve().then(prepare).then(
    () => report("ready"),
    error => {
      report("failed", error instanceof Error ? error.message : describeError(error))
      throw error
    },
  ).finally(() => { pending = undefined })
  return pending
}
