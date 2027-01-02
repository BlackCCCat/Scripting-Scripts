import { Script, type ScriptingApi } from "scripting"
import { tx } from "../core/i18n"
import { createHostIdentity, createPIN, pairThisDevice } from "../core/pair_setup"
import { logPairingFiles } from "../core/pairingDiagnostics"
import { checkLocalPairing, type LocalPublisher } from "../core/pairingPublisher"
import { savePairing, type PairingRecord } from "../core/pairing"
import { startPairingBackground } from "./pairingBackground"
import { releaseKeepAlive } from "../utils/keepalive"
import { deviceHub } from "./hub"
import { showPinNotice } from "./pinNotice"
import { loadConnectionSettings } from "./settings"
import { prepareVPN } from "./vpn"

const runLocal: LocalPublisher = queryParameters => {
  const cwd = Script.directory + "/python"
  const entry = cwd + "/pairing_local.py"
  logPairingFiles(cwd, entry, Script.metadata?.version ?? "?")
  return Python.runFile(entry, {cwd, queryParameters})
}

export function checkPairingSupport(signal: AbortSignal) {
  return checkLocalPairing(runLocal, signal)
}

export async function pairDevice(signal: AbortSignal,
  showPin: (pin: string, kept: boolean) => void, report: (message: string) => void) {
  signal.throwIfAborted()
  if (deviceHub.connected) throw new Error(tx("请先断开隧道再配对", "Disconnect the tunnel before pairing."))
  const settings = loadConnectionSettings()
  const reasons: Partial<Record<ScriptingApi, string>> = {
    fileSystem: tx("读取本机配对所需的 Python 脚本和依赖文件。", "Read the Python script and dependencies for on-device pairing."),
    pythonExecution: tx("运行 Python 配对服务，完成本机配对。", "Run the Python pairing service to pair this device."),
  }
  if (settings.source === "builtIn") {
    reasons.localDevVPN = tx("通过内置回环连接本机配对服务。", "Connect to the on-device pairing service through the built-in loopback.")
  }
  report(tx("正在检查配对权限…", "Checking pairing permissions…"))
  const granted: string[] = await Script.requestAccess(reasons)
  const missing = Object.keys(reasons).filter(key => !granted.includes(key))
  if (missing.length) throw new Error(tx("请在脚本权限中允许 ", "Allow in script permissions · ") + missing.join(", "))
  signal.throwIfAborted()
  await prepareVPN(settings, report)
  signal.throwIfAborted()
  let background: Awaited<ReturnType<typeof startPairingBackground>> | undefined
  let candidate: PairingRecord | undefined
  try {
    const code = createPIN()
    background = await startPairingBackground()
    const kept = background.active
    signal.throwIfAborted()
    report(tx("正在启动本机配对…", "Starting on-device pairing…"))
    const host = await createHostIdentity()
    let notice: ReturnType<typeof showPinNotice> | undefined
    try {
      candidate = await pairThisDevice(host, code, {
        signal,
        runLocal,
        onReady(expiresAt) {
          notice = showPinNotice(code, expiresAt, signal)
          showPin(code, kept)
        },
        onStatus: message => report(kept ? message : message + tx(" 后台保活不可用，切换应用时配对可能中断。",
          " Background execution is unavailable. Switching apps may interrupt pairing.")),
      })
    } finally {
      host.privateKey.fill(0)
      if (notice) {
        showPin("", false)
        const dismiss = await notice
        await dismiss()
      }
    }
    signal.throwIfAborted()
    report(tx("正在验证新配对记录…", "Verifying pairing…"))
    await deviceHub.openWith(candidate, report)
    try {
      signal.throwIfAborted()
      savePairing(candidate)
    } catch (error) {
      await deviceHub.disconnect()
      throw error
    }
  } finally {
    candidate?.privateKey.fill(0)
    background?.stopObserving()
    await releaseKeepAlive("pairing")
  }
}
