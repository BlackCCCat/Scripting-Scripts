import { Script } from "scripting"
import { getStrings, isChineseLanguage, loadActiveLanguage } from "../../utils/i18n"

const message = (zh: string, en: string) => isChineseLanguage(loadActiveLanguage()) ? zh : en

const cwd = Script.directory + "/python"
const site = (FileManager.applicationSupportDirectory || FileManager.documentsDirectory)
  + "/Reloc/VirtualAccessory/rubicon-0.6.0"
const quote = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'"
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export async function python(file: string, args: Record<string, string> = {}) {
  const result = await Python.runFile(cwd + "/" + file, { cwd, queryParameters: { site, ...args } })
  const marker = "VAP_RESULT="
  const line = result.output.split(/\r?\n/).findLast(item => item.startsWith(marker))
  if (!line || result.exitCode !== 0) {
    throw new Error(result.output.trim().split("\n").pop() || "Python exit " + result.exitCode)
  }
  const data = JSON.parse(line.slice(marker.length))
  if (!data.ok) throw new Error(data.error || message("Python 未返回成功结果", "No successful result from Python"))
  return data
}

export function needsPackage() {
  return !FileManager.existsSync(site + "/rubicon/objc/__init__.py")
    || !FileManager.existsSync(site + "/rubicon_objc-0.6.0.dist-info/METADATA")
}

export async function installPackage(check: () => void) {
  const permissions = await Script.requestAccess({
    shellExecution: getStrings(loadActiveLanguage()).virtual.shellReason,
  })
  check()
  if (!permissions.includes("shellExecution")) throw new Error(message("首次安装 rubicon-objc 需要 Shell 权限", "Allow Shell to install rubicon-objc on first use"))
  const args = " --disable-pip-version-check --no-input --no-cache-dir --only-binary=:all: --no-deps"
    + " --require-hashes --no-compile --upgrade --target " + quote(site) + " -r " + quote(cwd + "/requirements.txt")
  let result = await Shell.run("pip install" + args, { timeout: 65 })
  check()
  if (!result.timedOut && !result.cancelled &&
      (result.exitCode === 127 || /(?:pip: (?:command )?not found|command not found: pip)/i.test(result.output))) {
    result = await Shell.run("python -m pip install" + args, { timeout: 65 })
  }
  if (result.timedOut) throw new Error(message("pip 安装超时", "pip timed out"))
  if (result.cancelled) throw new Error(message("pip 安装已取消", "pip installation cancelled"))
  if (result.exitCode !== 0 || needsPackage()) {
    throw new Error(result.output.trim().split(/\r?\n/).slice(-3).join("\n") || message("rubicon-objc 安装失败", "Could not install rubicon-objc"))
  }
}

// One directory per run. Only the Python worker creates and destroys the endpoint.
// The marker also prevents a queued Python job from registering after cancellation.
export class PythonEndpoint {
  private readonly work = FileManager.temporaryDirectory + "/reloc-va-" + crypto.randomUUID()
  private job?: Promise<void>
  private error?: Error
  private stopped = false
  private timer?: ReturnType<typeof setTimeout>
  private next = 0
  private registered = false

  async open(connection: string, identifier: string,
    receive: (data: Uint8Array) => void, fail: (error: Error) => void) {
    if (this.stopped) throw new Error("Closed")
    FileManager.createDirectorySync(this.work, true)
    FileManager.writeAsStringSync(this.work + "/live", "1")
    this.job = python("endpoint.py", { mode: "listen", connection, identifier, work: this.work })
      .then(() => {
        if (!this.stopped) throw new Error(message("Python 端点意外结束", "Python endpoint exited unexpectedly"))
      }).catch(error => {
        this.error = error instanceof Error ? error : new Error(String(error))
        fail(this.error)
      })
    const limit = Date.now() + 10000
    while (!FileManager.existsSync(this.work + "/ready")) {
      if (this.error) throw this.error
      if (this.stopped) throw new Error(message("测试已取消", "Connection cancelled"))
      if (Date.now() >= limit) throw new Error(getStrings(loadActiveLanguage()).virtual.busy)
      await sleep(25)
    }
    const endpoint = FileManager.readAsStringSync(this.work + "/ready")
    this.registered = true
    let heartbeat = 0
    const poll = () => {
      if (this.stopped || this.error) return
      try {
        if (Date.now() - heartbeat >= 5000) {
          heartbeat = Date.now()
          FileManager.writeAsStringSync(this.work + "/heartbeat", String(heartbeat))
        }
        while (FileManager.existsSync(this.work + "/" + this.next)) {
          const path = this.work + "/" + this.next
          receive(FileManager.readAsBytesSync(path))
          FileManager.removeSync(path)
          this.next++
        }
        this.timer = setTimeout(poll, 15)
      } catch (e) {
        this.error = new Error(message("读取 Block 回调失败 · ", "Could not read the Block callback · ") + String(e))
        fail(this.error)
      }
    }
    poll()
    return endpoint
  }

  private stop() {
    this.stopped = true
    if (this.timer !== undefined) clearTimeout(this.timer)
    const flag = this.work + "/live"
    if (FileManager.existsSync(flag)) FileManager.removeSync(flag)
  }

  async close() {
    try {
      this.stop()
      if (!this.job) return
      let timeout: ReturnType<typeof setTimeout> | undefined
      const deadline = new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error(message("等待 Python 释放端点超时", "Timed out waiting for Python to release the endpoint"))), 2000)
      })
      try {
        await Promise.race([this.job, deadline])
      } finally {
        if (timeout !== undefined) clearTimeout(timeout)
      }
      if (this.registered && !FileManager.existsSync(this.work + "/released")) {
        throw this.error ?? new Error(message("未确认 Python 端点已释放", "Python did not confirm endpoint release"))
      }
    } finally {
      if (FileManager.existsSync(this.work)) FileManager.removeSync(this.work)
    }
  }
}
