import type { Selection } from "./selection"
import { requestMacAccess } from "./access"

// 只缓存原生函数，权限状态每次框选前重新读取。
let preflight: (() => boolean) | undefined
let request: (() => boolean) | undefined

function requestScreenRecording() {
  const { defineFunction } = require("FFI") as typeof import("FFI")
  const signature = { framework: "CoreGraphics", returns: "bool", parameters: [] } as const
  preflight ??= defineFunction("CGPreflightScreenCaptureAccess", signature)
  if (preflight()) return true
  request ??= defineFunction("CGRequestScreenCaptureAccess", signature)
  return request()
}

async function captureRegion(): Promise<Data | undefined> {
  const path = `${FileManager.temporaryDirectory}/translator-ocr-${UUID.string()}.png`
  let saved: boolean | undefined
  try {
    const startedAt = Date.now()
    // 由 Shell.run 在执行前申请并校验 Shell 权限，不以批量预检的返回值代替。
    const result = await Shell.run('/usr/sbin/screencapture -i -s -x -d -t png "$TRANSLATOR_CAPTURE"', {
      env: { TRANSLATOR_CAPTURE: path },
    }).catch((error: unknown) => {
      if ((error as { code?: string })?.code === "SCRIPT_API_ACCESS_DENIED" || String(error).includes("SCRIPT_API_ACCESS_DENIED")) {
        throw new Error("请在 Scripting 的「设置 → 脚本权限 → Translator」中允许「Shell 执行」，再按截图快捷键。")
      }
      throw error
    })
    if (result.timedOut) throw new Error("截图超时，请重试。")
    if (result.cancelled) throw new Error("Scripting 已取消截图命令。")
    saved = await FileManager.exists(path)
    if (!saved || result.exitCode !== 0) {
      const elapsed = Date.now() - startedAt
      const detail = result.output.trim().replaceAll(path, "截图文件").slice(0, 240)
      // Esc 和启动失败都可能没有输出。立即退出时不能静默当作手动取消。
      if (!saved && !detail && elapsed >= 400 && (result.exitCode === 0 || result.exitCode === 1)) return
      throw new Error(`系统截图工具退出（${result.exitCode}，${elapsed} ms）。${detail || "未生成截图，请检查 macOS 录屏权限。"}`)
    }
    return await FileManager.readAsData(path)
  } finally {
    // 只保留内存中的原生 Data，识别和网络翻译均不再依赖磁盘文件。
    if (saved ?? await FileManager.exists(path)) await FileManager.remove(path)
  }
}

export async function readScreenText(): Promise<Selection | undefined> {
  try {
    const grants = await requestMacAccess({
      fileSystem: "读取框选截图并立即删除临时图片。",
      cRuntime: "检查 macOS 是否允许 Scripting 获取你框选的屏幕内容。",
    })
    if (!grants.includes("fileSystem")) {
      return { message: "请在 Scripting 的「设置 → 脚本权限 → Translator」中允许「文件访问」，再按截图快捷键。" }
    }
    if (grants.includes("cRuntime") && !requestScreenRecording()) {
      return { message: "请在 macOS「系统设置 → 隐私与安全性 → 录屏与系统录音」中允许 Scripting for Mac，完全退出并重新打开 Scripting 后再截图。" }
    }
    const data = await captureRegion()
    if (!data) return
    const image = UIImage.fromData(data)
    if (!image) return { message: "无法读取截图，请重新框选。" }
    const { text } = await Vision.recognizeText(image, {
      recognitionLevel: "accurate",
      automaticallyDetectsLanguage: true,
      minimumTextHeight: 0,
    })
    const source = text.trim()
    return source ? { text: source } : { message: "截图中未识别到文字，请重新框选。" }
  } catch (error) {
    return { message: error instanceof Error ? error.message : "截图识别失败，请重试。" }
  }
}
