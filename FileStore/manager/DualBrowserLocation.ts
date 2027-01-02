import { useObservable, useRef, useState } from "scripting"

export interface LocalPaneLocation {
  root: string
  directory: string
  bookmarkName: string | null
}

export interface RemotePaneLocation {
  id: string
  root: string
  directory?: string
}

type Pane = "left" | "right"
type PaneLocation = { local?: LocalPaneLocation; remote?: RemotePaneLocation | null }

export function readPaneLocation(side: Pane): PaneLocation {
  const saved = Storage.get<PaneLocation>(`FileStore_BrowserLocation_${side}`) ?? {}
  const local = saved.local
  if (local && (!local.root || typeof local.root !== "string" || (local.bookmarkName != null && typeof local.bookmarkName !== "string"))) {
    return { ...saved, local: undefined }
  }
  return saved
}

export function savePaneLocation(side: Pane, update: PaneLocation): boolean {
  return Storage.set(`FileStore_BrowserLocation_${side}`, { ...readPaneLocation(side), ...update })
}

// 仅本机目录忽略书签末尾的斜杠；远端路径仍按原规则解析。
export function localPath(path: string): string {
  return path.replace(/\/+$/, "") || (path.startsWith("/") ? "/" : "")
}

export function restoreLocalRoutes(root: string, directory?: string): string[] {
  if (!root || !directory) return []
  return restoreDirectoryPaths(root, localPath(directory)).map(path => "browser:" + path)
}

export function localDirectoryFromPage(page: string): string | undefined {
  if (page.startsWith("browser:")) return page.slice(8).split("::", 1)[0]
}

export function lastLocalDirectory(pages: string[]): string | undefined {
  for (let i = pages.length - 1; i >= 0; i--) {
    const directory = localDirectoryFromPage(pages[i])
    if (directory) return directory
  }
}

export function isLocalLocationValid(root: string, directory: string): boolean {
  return !!root && !!directory && (localPath(root) === localPath(directory) || restoreLocalRoutes(root, directory).length > 0)
}

export function checkedLocalRoutes(root: string, saved?: LocalPaneLocation): string[] {
  if (!saved?.root || typeof saved.root !== "string" || typeof saved.directory !== "string") return []
  if (localPath(saved.root) !== localPath(root)) return []
  const routes = restoreLocalRoutes(root, saved.directory)
  try {
    return routes.length > 0 && FileManager.isDirectorySync(saved.directory) ? routes : []
  } catch {
    return []
  }
}

// 先将稳定的空数组绑定到原生栈。首次显示才恢复；返回或切换标签不重放历史。
export function useLocalStack(restore: () => string[]) {
  const path = useObservable<string[]>([])
  const started = useRef(false)
  const [ready, setReady] = useState(false)
  const onAppear = () => {
    if (started.current) return
    started.current = true
    const routes = path.value.length ? [] : restore()
    if (routes.length) path.setValue(routes)
    setReady(true)
  }
  return { path, ready, onAppear }
}

export function restoreDirectoryPaths(root: string, directory?: string): string[] {
  const prefix = root.endsWith("/") ? root : root + "/"
  if (!directory?.startsWith(prefix)) return []
  const parts = directory.slice(prefix.length).split("/")
  if (parts.some(part => !part || part === "." || part === "..")) return []
  return parts.map((_, index) => prefix + parts.slice(0, index + 1).join("/"))
}
