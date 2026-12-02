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
  return Storage.get<PaneLocation>(`FileStore_BrowserLocation_${side}`) ?? {}
}

export function savePaneLocation(side: Pane, update: PaneLocation): void {
  Storage.set(`FileStore_BrowserLocation_${side}`, { ...readPaneLocation(side), ...update })
}

export function restoreLocalRoutes(root: string, directory?: string): string[] {
  return restoreDirectoryPaths(root, directory).map(path => "browser:" + path)
}

export function restoreDirectoryPaths(root: string, directory?: string): string[] {
  const prefix = root.endsWith("/") ? root : root + "/"
  if (!directory?.startsWith(prefix)) return []
  const parts = directory.slice(prefix.length).split("/")
  if (parts.some(part => !part || part === "." || part === "..")) return []
  return parts.map((_, index) => prefix + parts.slice(0, index + 1).join("/"))
}
