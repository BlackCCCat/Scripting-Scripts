import { Path } from "scripting"
import { moduleFilePath, moduleNameFromContent, ensureStorage, loadModules, type ModuleInfo, getModulesDirResolved } from "./storage"
import { loadConfig } from "./config"
import { downloadWithProgress } from "./stream_downloader"
import { ModuleContentError, ModuleHTMLResponseError, validateDownloadedModule } from "./module_validation"
import { formatModuleHttpStatus } from "./module_http"

const MAX_HTML_RETRIES = 2

export type DownloadModuleOptions = {
  mode?: "stream" | "direct"
}

function injectNameFlag(content: string): string {
  if (content.includes("🔗")) return content
  return content.replace(/#!\s*name\s*=/i, "#!name=🔗")
}

function injectCategory(content: string, category?: string): string {
  const cat = String(category ?? "").trim()
  if (!cat) return content
  const line = `#!category=${cat}`
  if (/^\s*#!\s*category\s*=.*$/im.test(content)) {
    return content.replace(/^\s*#!\s*category\s*=.*$/im, line)
  }
  return `${line}\n${content}`
}

function injectUrl(content: string, url?: string, preferredPrefix?: string): string {
  const u = String(url ?? "").trim()
  if (!u) return content
  const cfg = loadConfig()
  const prefixes = String(cfg.linkPatternsText ?? "")
    .split(/\r?\n/g)
    .filter((s) => s.trim().length > 0)
  const first = preferredPrefix && prefixes.includes(preferredPrefix) ? preferredPrefix : prefixes[0] ?? "#url="
  const lines = String(content ?? "").split(/\r?\n/g)
  const filtered = lines.filter((line) => {
    const t = line.trimStart()
    return !prefixes.some((p) => t.startsWith(p))
  })
  return `${first}${u}\n${filtered.join("\n")}`
}

async function fetchModuleText(url: string): Promise<string> {
  const fetchFn: any = (globalThis as any).fetch
  if (typeof fetchFn !== "function") throw new Error("fetch 不可用")

  const res = await fetchFn(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      Accept: "text/plain,text/*,*/*",
    },
  })
  if (!res?.ok) {
    throw new Error(formatModuleHttpStatus(res?.status ?? 0, res?.statusText))
  }
  if (typeof res.text !== "function") throw new Error("Response.text 不可用")
  return String(await res.text())
}

async function describeDownloadFailure(error: unknown, url: string, checkResponse: boolean): Promise<string> {
  const message = error instanceof Error ? error.message : String(error)
  if (!checkResponse || !(error instanceof ModuleContentError)) return message

  // The background task exposes its file, not the HTTP response.
  try {
    const fetchFn: typeof import("scripting").fetch = (globalThis as any).fetch
    const response = await fetchFn(url, { timeout: 8 })
    const status = formatModuleHttpStatus(response.status, response.statusText)
    const contentType = response.headers.get("content-type")?.split(";")[0]?.trim()
    const reader = response.body?.getReader()
    if (reader) void reader.cancel().catch(() => {}).finally(() => reader.releaseLock())
    if (!response.ok) return `复查下载地址：${status}。未写入本地文件。`
    return `${message}\n复查下载地址：${status}${contentType ? ` · ${contentType}` : ""}`
  } catch {
    return `${message}\n未能复查下载地址的 HTTP 状态。`
  }
}

async function writeFinalModule(
  fm: any,
  info: ModuleInfo & { linkPrefix?: string },
  targetDir: string,
  rawText: string
): Promise<string> {
  validateDownloadedModule(rawText)

  const autoNamed = !info.name.trim()
  const name = autoNamed ? moduleNameFromContent(rawText) : info.name
  const path = moduleFilePath(name, targetDir)
  if (autoNamed) {
    if ((await loadModules()).some(module => module.name === name) || await fm.exists(path)) {
      throw new Error(`模块名称已存在：${name}`)
    }
  }

  let content = injectNameFlag(rawText)
  content = injectUrl(content, info.link, info.linkPrefix)
  content = injectCategory(content, info.category)

  await fm.writeAsString(path, content)
  return name
}

async function downloadModuleDirect(
  fm: any,
  info: ModuleInfo & { linkPrefix?: string },
  targetDir: string
): Promise<string> {
  const text = await fetchModuleText(info.link)
  return writeFinalModule(fm, info, targetDir, text)
}

async function downloadModuleStream(
  fm: any,
  info: ModuleInfo & { linkPrefix?: string },
  targetDir: string
): Promise<string> {
  const tmpDir = fm.temporaryDirectory ?? Path.join(Path.dirname(moduleFilePath(info.name, targetDir)), ".tmp")
  const tmpPath = Path.join(tmpDir, `${info.name}_${Date.now()}.tmp`)

  try {
    try {
      await downloadWithProgress(info.link, tmpPath)
    } catch (e: any) {
      throw new Error(`下载失败: ${String(e?.message ?? e)}`)
    }

    let text: string
    try {
      text = await fm.readAsString(tmpPath)
    } catch (e: any) {
      throw new Error(`读取文件失败: ${String(e?.message ?? e)}`)
    }
    return await writeFinalModule(fm, info, targetDir, text)
  } finally {
    try {
      if (typeof fm.remove === "function") await fm.remove(tmpPath)
      else if (typeof fm.removeSync === "function") fm.removeSync(tmpPath)
    } catch {}
  }
}

export async function downloadModule(
  info: ModuleInfo & { linkPrefix?: string },
  options: DownloadModuleOptions = {}
): Promise<{ ok: boolean; message?: string; name?: string }> {
  await ensureStorage()

  const fm: any = (globalThis as any).FileManager
  if (!fm?.writeAsString) {
    return { ok: false, message: "FileManager.writeAsString 不可用" }
  }
  if (options.mode !== "direct" && !fm?.readAsString) {
    return { ok: false, message: "FileManager.readAsString 不可用" }
  }

  const targetDir = info.saveDir ?? (await getModulesDirResolved())
  for (let retries = 0; ; retries += 1) {
    try {
      const name = options.mode === "direct"
        ? await downloadModuleDirect(fm, info, targetDir)
        : await downloadModuleStream(fm, info, targetDir)
      return { ok: true, name }
    } catch (error) {
      if (!(error instanceof ModuleHTMLResponseError) || retries >= MAX_HTML_RETRIES) {
        const message = await describeDownloadFailure(error, info.link, options.mode !== "direct")
        return { ok: false, message: retries > 0 ? `${message}\n已自动重试 ${retries} 次。` : message }
      }
      await new Promise<void>(resolve => setTimeout(resolve, (retries + 1) * 500))
    }
  }
}
