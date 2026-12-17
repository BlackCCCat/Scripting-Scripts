import type { CaisSettings } from "../types"
import { normalizeFavoriteDelimiter, validatePrivateFieldRules } from "../utils/favorite_fields"
import { iCloudAppRootDirectory, isICloudAvailable } from "./paths"
import { loadSettings, saveSettings } from "./settings_store"

const FILE = "favorite_settings.json"
const REVISIONS_KEY = "cais_favorite_setting_revisions_v1"
const keys = ["favoriteFieldDelimiter", "favoriteFieldPrivacyEnabled", "favoriteFieldPrivateKeywords"] as const
type Key = typeof keys[number]
type Values = Pick<CaisSettings, Key>
type Revisions = Record<Key, number>
type Document = { version: 1; values: Values; updatedAt: Revisions }

// Project explicitly: even a valid document must never inject device settings.
export function favoriteSettings(settings: Values): Values {
  return {
    favoriteFieldDelimiter: settings.favoriteFieldDelimiter,
    favoriteFieldPrivacyEnabled: settings.favoriteFieldPrivacyEnabled,
    favoriteFieldPrivateKeywords: settings.favoriteFieldPrivateKeywords,
  }
}

export function favoritesDiffer(a: Values, b: Values) {
  return keys.some((key) => a[key] !== b[key])
}

function revisions(): Partial<Revisions> {
  return Storage.get<Revisions>(REVISIONS_KEY) ?? {}
}

// A second window may have pulled changes since this form was rendered.
export function saveWithFavoriteEdits(previous: CaisSettings, draft: CaisSettings) {
  if (!previous.iCloudSync && !draft.iCloudSync) return saveSettings(draft)
  const latest = previous.iCloudSync ? loadSettings() : previous
  const edits = favoriteSettings(draft)
  for (const key of keys) {
    if (draft[key] === previous[key]) Object.assign(edits, { [key]: latest[key] })
  }
  const next = saveSettings({ ...draft, ...edits })
  if (previous.iCloudSync !== next.iCloudSync) {
    Storage.remove(REVISIONS_KEY)
    return next
  }
  if (!favoritesDiffer(latest, next)) return next
  const times = revisions()
  for (const key of keys) {
    if (latest[key] !== next[key]) times[key] = Math.max(Date.now(), (times[key] ?? 0) + 1)
  }
  Storage.set(REVISIONS_KEY, times)
  return next
}

function validValues(values: Values) {
  return typeof values?.favoriteFieldDelimiter === "string" &&
    normalizeFavoriteDelimiter(values.favoriteFieldDelimiter) === values.favoriteFieldDelimiter &&
    typeof values.favoriteFieldPrivacyEnabled === "boolean" &&
    typeof values.favoriteFieldPrivateKeywords === "string" &&
    !validatePrivateFieldRules(values.favoriteFieldPrivateKeywords)
}

async function readDocument(path: string): Promise<Document | null> {
  const fm = FileManager
  const exists = await fm.exists(path)
  const placeholder = !exists && await fm.exists(`${iCloudAppRootDirectory()}/.${FILE}.icloud`)
  if (!exists && !placeholder) return null
  if ((placeholder || (fm.isFileStoredIniCloud(path) && !fm.isiCloudFileDownloaded(path))) &&
    !await fm.downloadFileFromiCloud(path)) {
    throw new Error("收藏设置尚未下载")
  }
  const doc: Document = JSON.parse(await fm.readAsString(path))
  if (doc?.version !== 1 || !validValues(doc.values) ||
    !keys.every((key) => Number.isSafeInteger(doc.updatedAt?.[key]) && doc.updatedAt[key] > 0)) {
    throw new Error("收藏设置文件无效")
  }
  return doc
}

async function sync(stopped: () => boolean, onApplied: (settings: CaisSettings) => void) {
  if (!isICloudAvailable()) return
  const root = iCloudAppRootDirectory()
  const path = `${root}/${FILE}`
  if (!await FileManager.exists(root)) await FileManager.createDirectory(root, true)
  const remote = await readDocument(path)
  // Re-read local values after awaiting iCloud: the user may have edited or disabled sync.
  if (stopped()) return
  const local = loadSettings()
  if (!local.iCloudSync || !validValues(local)) return
  const times = revisions()
  const updatedAt = {} as Revisions
  const values = favoriteSettings(local)
  let upload = !remote
  for (const key of keys) {
    const localTime = times[key] ?? 0
    if (remote && remote.updatedAt[key] >= localTime) {
      Object.assign(values, { [key]: remote.values[key] })
      updatedAt[key] = remote.updatedAt[key]
    } else {
      updatedAt[key] = localTime || Date.now()
      upload = true
    }
  }
  if (favoritesDiffer(local, values)) onApplied(saveSettings({ ...local, ...values }))
  if (keys.some((key) => times[key] !== updatedAt[key])) Storage.set(REVISIONS_KEY, updatedAt)
  if (upload) {
    const doc: Document = { version: 1, values, updatedAt }
    await FileManager.writeAsString(path, JSON.stringify(doc))
  }
}

export function startFavoriteSettingsSync(onApplied: (settings: CaisSettings) => void) {
  let stopped = false
  let running = false
  let pending = false
  let timer: number | undefined

  function request(delay = 0) {
    if (stopped) return
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(run, delay)
  }

  async function run() {
    timer = undefined
    if (running) {
      pending = true
      return
    }
    running = true
    try {
      await sync(() => stopped, onApplied)
    } catch {
      console.warn("[CAIS] 收藏设置同步暂不可用，保留本机设置，稍后重试。")
    } finally {
      running = false
      if (timer === undefined) request(pending ? 0 : 60000)
      pending = false
    }
  }

  request()
  return {
    request,
    stop() {
      stopped = true
      if (timer !== undefined) clearTimeout(timer)
    },
  }
}
