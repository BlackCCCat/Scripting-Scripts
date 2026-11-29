// 拖拽放置处理工具 — 从外部 App 拖入文件/文本/URL 到本应用的目录
// 配合 GeneralBrowser、MountDirectoriesPage 的 onDrop 使用

import { Path } from 'scripting'
import { ensureDir, makeTimestamp } from './importHelpers'
import { packLivePhoto } from './LivePhotoPacker'
import { writeToUniquePath } from './utils'
import { showToast } from './ToastManager'

// 接受的 UTType — 覆盖文件、URL、文本、图片

// 最近一次应用内拖拽的源文件路径（用于在拖放目标端获取原始文件名）
let _dragSourcePath: string | null = null
const SFTP_DRAG_PREFIX = "FileStoreSftpDrag-"
const SFTP_DRAG_TOKEN = /^FileStoreSftpDrag-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
let sftpDrag: {
  path: string
  target: object
  transfer: (directory: string) => Promise<void>
  timeout: ReturnType<typeof setTimeout>
} | null = null

async function removeDragFile(path: string) {
  try {
    await FileManager.remove(path)
  } catch {
    console.log("[FileStore SFTP drop] temporary cleanup failed")
  }
}

function clearSftpDrag() {
  const drag = sftpDrag
  sftpDrag = null
  if (!drag) return
  try {
    clearTimeout(drag.timeout)
  } catch {
    console.log("[FileStore SFTP drop] timer cleanup failed")
  }
  void removeDragFile(drag.path)
}

export function setDragSourcePath(path: string | null) {
  _dragSourcePath = path
  if (path) clearSftpDrag()
}

export function getDragSourcePath(): string | null {
  return _dragSourcePath
}

export function createSftpDragItem(target: object, transfer: (directory: string) => Promise<void>): ItemProvider {
  setDragSourcePath(null)
  clearSftpDrag()
  // 使用与本机拖放相同的原生文件表示。临时文件只包含一次性标识。
  const markerName = SFTP_DRAG_PREFIX + UUID.string()
  const path = Path.join(FileManager.temporaryDirectory, markerName + ".txt")
  try {
    FileManager.writeAsStringSync(path, markerName)
    const provider = ItemProvider.fromFilePath(path)
    sftpDrag = { path, target, transfer, timeout: setTimeout(clearSftpDrag, 300_000) }
    return provider
  } catch {
    void removeDragFile(path)
    showToast("无法开始 SFTP 文件拖放")
    return ItemProvider.fromText("")
  }
}

function hasSftpDragFilename(path: string): boolean {
  return path.endsWith(".txt") && SFTP_DRAG_TOKEN.test(Path.basename(path, ".txt"))
}

async function discardSftpDragFile(path: string): Promise<boolean> {
  if (!hasSftpDragFilename(path)) return false
  await removeDragFile(path)
  return true
}

export const SFTP_UPLOAD_TYPES: UTType[] = ["public.file-url", "public.data", "public.content", "public.item"]

function startFileReads(provider: ItemProvider): Map<UTType, Promise<string | null>> {
  const isFile = provider.hasItemConforming("public.file-url")
  if (!isFile && provider.hasItemConforming("public.url")) return new Map()
  const types = new Set<UTType>(isFile ? ["public.file-url", ...provider.registeredTypes] : provider.registeredTypes)
  if (types.size === 0) types.add("public.item")
  types.delete("public.url")
  // 语义上符合 file-url 不保证它有对应的文件表示。必须在放置回调内启动备用读取。
  return new Map([...types].map(type => {
    try { return [type, provider.loadFilePath(type).catch(() => null)] }
    catch { return [type, Promise.resolve(null)] }
  }))
}

async function getDroppedFile(reads: Map<UTType, Promise<string | null>>): Promise<string | null> {
  let selected: string | null = null
  for (const request of reads.values()) {
    selected = await request
    if (selected) break
  }
  if (selected) {
    const keep = selected
    void Promise.all(reads.values()).then(paths =>
      Promise.all([...new Set(paths)].filter((path): path is string => path != null && path !== keep).map(removeDragFile))
    )
  }
  return selected
}

export function receiveSftpPaneDrop(info: DropInfo, target: object, directory: string): boolean {
  const drag = sftpDrag
  if (!drag || drag.target !== target || !directory) return false
  if (info.itemProviders(DROP_ACCEPTED_TYPES).length === 0) {
    showToast("未收到拖入的项目")
    return false
  }

  // 配对目标与唯一的活动拖拽已能确认本次会话。临时文件只用于创建原生
  // ItemProvider，接收端不再依赖其结果；系统会在 performDrop 返回后撤销访问。
  sftpDrag = null
  const reportFailure = (error: unknown) => {
    const detail = error instanceof Error ? error.message : String(error)
    showToast(`SFTP 传输失败：${detail}`)
  }
  Thread.runInMain(() => {
    try {
      clearTimeout(drag.timeout)
    } catch {
      console.log("[FileStore SFTP drop] timer cleanup failed")
    }
    void removeDragFile(drag.path)
    void drag.transfer(directory).catch(reportFailure)
  })
  return true
}

export function loadSftpUpload(providers: ItemProvider[]): Promise<string | null> | undefined {
  for (const provider of providers) {
    const reads = startFileReads(provider)
    if (reads.size === 0) continue
    setDragSourcePath(null)
    return getDroppedFile(reads).then(async path => {
      return path && !await discardSftpDragFile(path) ? path : null
    })
  }
}

export const DROP_ACCEPTED_TYPES: UTType[] = [
  "public.item",
  "public.content",
  "public.data",
  "public.file-url",
  "public.folder",
  "public.directory",
  "public.url",
  "public.text",
  "public.plain-text",
  "public.utf8-plain-text",
  "public.image",
  "com.apple.live-photo",
]

// 仅文件类型（用于文件导入兜底）
const FILE_TYPES: UTType[] = ["public.item", "public.content", "public.data", "public.file-url", "public.folder", "public.directory"]

/**
 * 把从外部拖入的项目导入到指定目录。
 * 需在 performDrop 回调内同步调用（读取动作必须在 performDrop 返回前启动）。
 */
export async function handleDropToDirectory(
  info: DropInfo,
  dirPath: string,
  onRefresh: () => void,
): Promise<string[]> {
  console.log('handleDropToDirectory called, dirPath:', dirPath)
  //  必须在任何 await 之前同步调用 itemProviders（performDrop 返回后 DropInfo 失效）
  const providers = info.itemProviders(DROP_ACCEPTED_TYPES)
  console.log('handleDropToDirectory: providers count:', providers.length)
  return handleItemProvidersToDirectory(providers, dirPath, onRefresh)
}

export async function handleItemProvidersToDirectory(
  providers: ItemProvider[],
  dirPath: string,
  onRefresh: () => void,
): Promise<string[]> {
  console.log('handleItemProvidersToDirectory called, dirPath:', dirPath, 'providers:', providers.length)
  if (providers.length === 0) return []

  // 普通导入在写入时才创建目录。SFTP 放置需先选择操作，并由下载逻辑检查本机目录。
  let directoryReady: Promise<void> | undefined
  const ensureDirectory = () => directoryReady ??= ensureDir(dirPath)
  const results = providers.map((provider, index) =>
    readAndImportProvider(provider, dirPath, index, ensureDirectory)
  )

  const imported = await Promise.allSettled(results)
  const successPaths: string[] = []
  imported.forEach(r => {
    if (r.status === 'fulfilled' && r.value) {
      successPaths.push(r.value)
    }
  })
  if (successPaths.length > 0) {
    onRefresh()
  }
  return successPaths
}

/**
 * 读取单个 ItemProvider 并保存到目标目录
 */
async function readAndImportProvider(
  provider: ItemProvider,
  dirPath: string,
  index: number,
  ensureDirectory: () => Promise<void>,
): Promise<string | null> {
  const ts = makeTimestamp()
  const types = provider.registeredTypes || []
  // ─── 0. 应用内拖拽：直接从记录的源路径复制（跳过 ItemProvider）───
  const dragSource = getDragSourcePath()
  if (dragSource) {
    setDragSourcePath(null)
    // FileManager.copyFile 对应 NSFileManager.copyItem，支持递归复制整个目录
    // （含文件夹拖到对面栏、目录内拖入子文件夹等场景）
    await ensureDirectory()
    const name = Path.basename(dragSource)
    const { path: dest } = await writeToUniquePath(Path.join(dirPath, name), (targetPath) => FileManager.copyFile(dragSource, targetPath))
    console.log(`应用内拖拽复制: ${name} -> ${dirPath}`)
    return dest
  }

  // 不依赖 canLoadLivePhoto() 预检：部分拖放来源会将实况照片声明为普通图片，
  // 但 loadLivePhoto() 仍可取得配对资源。必须立刻启动请求，不能等其他异步分支。
  const initialReads = sftpDrag ? startFileReads(provider) : undefined
  const livePhotoRequest = provider.loadLivePhoto().catch(() => null)
  const urlRequest = types.includes("public.url") && !provider.hasItemConforming("public.file-url")
    ? provider.loadURL().catch(() => null) : undefined
  const initialFile = initialReads ? await getDroppedFile(initialReads) : null
  if (initialFile && await discardSftpDragFile(initialFile)) return null

  // ─── 1. 优先读取实况照片并打包为单个 .live 文件 ───
  // 仅在完整打包成功后返回，否则继续走下面的文件/图片等回退路径。
  try {
    const livePhoto = await livePhotoRequest
    if (livePhoto) {
      const packed = packDroppedLivePhoto(await livePhoto.getAssetResources())
      if (packed) {
        if (initialFile) await FileManager.remove(initialFile).catch(() => {})
        await ensureDirectory()
        const name = `LIVE_${ts}.live`
        const { path: destPath } = await writeToUniquePath(Path.join(dirPath, name), (targetPath) => FileManager.writeAsData(targetPath, packed))
        console.log(`拖拽导入实况照片: ${name} -> ${dirPath}`)
        return destPath
      }
      console.log('实况照片资源不完整，回退到普通拖拽导入')
    }
  } catch (e) {
    console.log('实况照片打包失败，回退到普通拖拽导入:', e)
  }

  // ─── 2. 优先尝试 loadFilePath（其他 app 拖出的真实文件）───
  const fileLoadTypes = [...new Set([...FILE_TYPES, ...types])].filter(type => !initialReads?.has(type))
  for (const type of [null, ...fileLoadTypes]) {
    let filePath: string | null
    try {
      filePath = type === null ? initialFile : await provider.loadFilePath(type)
    } catch (e) {
      console.log(`loadFilePath(${type}) 失败:`, e)
      continue
    }
    if (!filePath) continue
    if (type !== null && await discardSftpDragFile(filePath)) return null
    try {
      await ensureDirectory()
      const name = Path.basename(filePath)
      const { path: dest } = await writeToUniquePath(Path.join(dirPath, name), (targetPath) => FileManager.copyFile(filePath, targetPath))
      try { await FileManager.remove(filePath) } catch {}
      console.log(`拖拽导入文件: ${name} -> ${dirPath}`)
      return dest
    } catch (e) {
      console.log(`loadFilePath(${type}) 失败:`, e)
    }
  }

  // ─── 3. 尝试 loadUIImage（图片）───
  const canLoadImage = provider.canLoadUIImage?.() ?? provider.hasItemConforming("public.image")
  if (canLoadImage) {
    try {
      const image = await provider.loadUIImage()
      if (image) {
        await ensureDirectory()
        const jpegData = image.toJPEGData(0.92)
        if (jpegData) {
          const name = `IMG_${ts}.jpg`
          const { path: destPath } = await writeToUniquePath(Path.join(dirPath, name), (targetPath) => FileManager.writeAsData(targetPath, jpegData))
          console.log(`拖拽导入图片: ${name} -> ${dirPath}`)
          return destPath
        }
      }
    } catch (e) {
      console.log('loadUIImage 失败:', e)
    }
  }

  // ─── 4. 尝试 loadURL（URL 链接）───
  if (
    types.includes("public.url") ||
    types.includes("public.file-url") ||
    provider.hasItemConforming("public.url")
  ) {
    try {
      const url = await (urlRequest ?? provider.loadURL())
      if (url) {
        await ensureDirectory()
        const weblocContent = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>URL</key>
  <string>${escapeXml(url)}</string>
</dict>
</plist>`
        const name = `URL_${ts}.webloc`
        const { path: destPath } = await writeToUniquePath(Path.join(dirPath, name), (targetPath) => FileManager.writeAsString(targetPath, weblocContent, 'utf8'))
        console.log(`拖拽导入 URL: ${url} -> ${dirPath}`)
        return destPath
      }
    } catch (e) {
      console.log('loadURL 失败:', e)
    }
  }

  // ─── 5. 尝试 loadText（文本）───
  if (
    types.includes("public.text") ||
    types.includes("public.plain-text") ||
    types.includes("public.utf8-plain-text") ||
    provider.hasItemConforming("public.text")
  ) {
    try {
      const text = await provider.loadText()
      if (text && text.length > 0) {
        await ensureDirectory()
        const name = `Text_${ts}.txt`
        const { path: destPath } = await writeToUniquePath(Path.join(dirPath, name), (targetPath) => FileManager.writeAsString(targetPath, text, 'utf8'))
        console.log(`拖拽导入文本: ${name} -> ${dirPath}`)
        return destPath
      }
    } catch (e) {
      console.log('loadText 失败:', e)
    }
  }

  // ─── 6. 最终兜底：loadData 通用二进制 ───
  for (const type of types) {
    try {
      const data = await provider.loadData(type)
      if (data) {
        await ensureDirectory()
        const ext = typeToExtension(type)
        const name = `data_${ts}.${ext}`
        const { path: destPath } = await writeToUniquePath(Path.join(dirPath, name), (targetPath) => FileManager.writeAsData(targetPath, data))
        console.log(`拖拽导入数据: ${name} -> ${dirPath}`)
        return destPath
      }
    } catch {}
  }

  console.log(`无法读取拖入的项目 #${index + 1}`)
  return null
}

function packDroppedLivePhoto(
  resources: Array<{ data: Data; contentType: UTType; originalFilename: string }>,
): Data | null {
  let imageData: Data | null = null
  let imageExt: string | null = null
  let videoData: Data | null = null

  for (const resource of resources) {
    const contentType = String(resource.contentType || '').toLowerCase()
    const filename = resource.originalFilename || ''
    const filenameExt = Path.extname(filename).toLowerCase().replace(/^\./, '')
    const resolvedImageExt = imageExtensionForLivePhotoResource(contentType, filenameExt)

    if (!imageData && resolvedImageExt) {
      imageData = resource.data
      imageExt = resolvedImageExt
      continue
    }

    if (!videoData && isLivePhotoVideoResource(contentType, filenameExt)) {
      videoData = resource.data
    }
  }

  return imageData && imageExt && videoData ? packLivePhoto(imageData, imageExt, videoData) : null
}

function imageExtensionForLivePhotoResource(contentType: string, filenameExt: string): string | null {
  const extensionByType: Record<string, string> = {
    'public.heic': 'heic',
    'public.heif': 'heif',
    'public.jpeg': 'jpg',
    'public.png': 'png',
  }
  if (extensionByType[contentType]) return extensionByType[contentType]
  if (['heic', 'heif', 'jpg', 'jpeg', 'png', 'dng'].includes(filenameExt)) {
    return filenameExt === 'jpeg' ? 'jpg' : filenameExt
  }
  return null
}

function isLivePhotoVideoResource(contentType: string, filenameExt: string): boolean {
  return (
    contentType === 'com.apple.quicktime-movie' ||
    contentType === 'public.movie' ||
    contentType === 'public.video' ||
    contentType === 'public.mpeg-4' ||
    filenameExt === 'mov'
  )
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function typeToExtension(type: UTType): string {
  const map: Record<string, string> = {
    'public.jpeg': 'jpg',
    'public.png': 'png',
    'public.gif': 'gif',
    'public.heic': 'heic',
    'public.heif': 'heif',
    'public.mpeg-4': 'mp4',
    'public.plain-text': 'txt',
    'public.rtf': 'rtf',
    'com.adobe.pdf': 'pdf',
    'public.zip-archive': 'zip',
    'org.openxmlformats.wordprocessingml.document': 'docx',
  }
  return map[type] || 'bin'
}
