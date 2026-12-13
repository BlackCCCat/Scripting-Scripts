import { Path } from "scripting"
import type { WorkspaceId } from "../types"
import { createId } from "./id"
import { openThumbnailReader, type ThumbnailReader } from "./pdf_thumbnail"

type Receive = (file: string) => void
type Request = { path: string; index: number; listeners: Set<Receive> }
type Folder = { directory: string; pages: Map<number, string> }

const root = Path.join(FileManager.temporaryDirectory, createId("PDFHelperPreviews"))
const folders = new Map<string, Folder>()
const readers = new Map<string, ThumbnailReader | null>()
const pending = new Map<string, Request>()
const scrolling = new Set<WorkspaceId>()
let timer: number | undefined
let active: Promise<void> | undefined
let running: Request | undefined
let closed = false

export function cachedThumbnail(path: string, index: number) {
  return folders.get(path)?.pages.get(index)
}

// Never keep a decoded bitmap per page. Only the last two native readers are retained.
function render(path: string, index: number) {
  let reader = readers.get(path)
  if (reader === undefined) reader = openThumbnailReader(path)
  readers.delete(path)
  readers.set(path, reader)
  if (readers.size > 2) readers.delete(readers.keys().next().value!)
  return reader?.(index)
}

function schedule(delay: number) {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
  if (closed || active || scrolling.size || !pending.size) return
  timer = setTimeout(() => {
    timer = undefined
    // The UIKit bridge requires the main thread even for PDFPage lookup.
    if (Thread.isMainThread) startNext()
    else Thread.runInMain(startNext)
  }, delay)
}

function startNext() {
  if (closed || active || scrolling.size || timer !== undefined) return
  const next = pending.entries().next()
  if (next.done) return
  const [key, request] = next.value
  running = request
  active = generate(key, request).finally(() => {
    request.listeners.clear()
    if (pending.get(key) === request) pending.delete(key)
    active = undefined
    running = undefined
    schedule(16)
  })
}

async function generate(key: string, request: Request) {
  const { path, index, listeners } = request
  try {
    const png = render(path, index)
    if (!png || pending.get(key) !== request) return
    let folder = folders.get(path)
    if (!folder) {
      const directory = Path.join(root, createId("document"))
      await FileManager.createDirectory(directory, true)
      if (pending.get(key) !== request) {
        await FileManager.remove(directory)
        return
      }
      folder = { directory, pages: new Map() }
      folders.set(path, folder)
    }
    const file = Path.join(folder.directory, index + ".png")
    await FileManager.writeAsData(file, png)
    if (pending.get(key) !== request) return
    folder.pages.set(index, file)
    for (const receive of listeners) receive(file)
  } catch {
    // Preview failure leaves the existing PDF icon and export actions available.
  }
}

export function setThumbnailScrolling(workspace: WorkspaceId, moving: boolean) {
  if (moving) scrolling.add(workspace)
  else if (!scrolling.delete(workspace)) return
  schedule(60)
}

export function requestThumbnail(path: string, index: number, receive: Receive) {
  const file = cachedThumbnail(path, index)
  if (file) {
    receive(file)
    return
  }
  if (closed) return
  const key = `${index}:${path}`
  const existing = pending.get(key)
  const request = existing ?? { path, index, listeners: new Set<Receive>() }
  request.listeners.add(receive)
  if (!existing) {
    pending.set(key, request)
    schedule(80)
  }
  return () => {
    request.listeners.delete(receive)
    // Finish an already started page for reuse, but never notify an offscreen row.
    if (!request.listeners.size && request !== running && pending.get(key) === request) {
      pending.delete(key)
      if (!pending.size) schedule(0)
    }
  }
}

export function retainThumbnailPaths(paths: string[]) {
  const keep = new Set(paths)
  for (const path of readers.keys()) if (!keep.has(path)) readers.delete(path)
  for (const [key, item] of pending) if (!keep.has(item.path)) pending.delete(key)
  for (const [path, folder] of folders) {
    if (keep.has(path)) continue
    folders.delete(path)
    // A reimport of the same path gets a new directory, even during a pending write.
    void Promise.resolve(active).then(() => FileManager.remove(folder.directory)).catch(() => {})
  }
  if (!pending.size) schedule(0)
}

export async function disposeThumbnails() {
  closed = true
  pending.clear()
  schedule(0)
  await active
  readers.clear()
  folders.clear()
  try { await FileManager.remove(root) } catch {}
}
