import type { ModuleInfo } from "./storage"

export type DownloadFailure = { module: ModuleInfo; reason: string }

export function downloadFailureKey(module: ModuleInfo): string {
  return module.filePath ? `file:${module.filePath}` : `link:${module.link}`
}

export function mergeDownloadFailures(
  previous: DownloadFailure[],
  attempted: ModuleInfo[],
  failures: DownloadFailure[],
): DownloadFailure[] {
  const keys = new Set(attempted.map(downloadFailureKey))
  return [...previous.filter(item => !keys.has(downloadFailureKey(item.module))), ...failures]
}
