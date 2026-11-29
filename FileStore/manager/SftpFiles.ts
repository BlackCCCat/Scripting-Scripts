import { Path } from "scripting"
import { writeToUniquePath } from "./pathUtils"

const CHUNK_SIZE = 64 * 1024
type RemoteEntry = Awaited<ReturnType<SFTPClient["readDirectory"]>>[number]

export function safeSftpName(name: string): boolean {
  return !!name && name !== "." && name !== ".." && !/[/\\\x00-\x1f]/.test(name)
}

export function sftpPath(directory: string, name: string): string {
  if (!safeSftpName(name)) throw new Error("文件名包含无法使用的字符")
  return directory.endsWith("/") ? directory + name : directory + "/" + name
}

export function sftpParent(path: string): string | null {
  if (!path || path === "/" || /^\/?[a-z]:\/?$/i.test(path)) return null
  const clean = path.replace(/\/$/, "")
  const parent = clean.slice(0, Math.max(0, clean.lastIndexOf("/"))) || "/"
  return /^\/?[a-z]:$/i.test(parent) ? parent + "/" : parent
}

export function sftpEntryKind(entry: RemoteEntry): "directory" | "file" | undefined {
  const mode = (entry.attributes.permissions ?? 0) & 0o170000
  if (mode === 0o040000 || (!mode && entry.longname.startsWith("d"))) return "directory"
  if (mode === 0o100000 || (!mode && entry.longname.startsWith("-"))) return "file"
  return undefined
}

export async function downloadSftpFile(
  sftp: SFTPClient,
  remotePath: string,
  name: string,
  localDirectory: string,
  onProgress?: (written: number, total: number) => void,
): Promise<string> {
  if (!safeSftpName(name)) throw new Error("无法在本机保存此文件名")
  if (!(await FileManager.isDirectory(localDirectory))) throw new Error("目标本机目录不可用")
  const initial = await sftp.getAttributes(remotePath)
  const kind = (initial.permissions ?? 0) & 0o170000
  const size = initial.size
  if (size == null || !Number.isSafeInteger(size) || size < 0 || (kind !== 0 && kind !== 0o100000)) {
    throw new Error("无法读取远端文件的大小或类型")
  }
  onProgress?.(0, size)
  const staging = Path.join(localDirectory, `.filestore-${UUID.string()}`)
  await FileManager.createDirectory(staging)
  const partial = Path.join(staging, name)
  try {
    const source = await sftp.openFile(remotePath, "read")
    try {
      await FileManager.writeAsData(partial, Data.fromIntArray([]))
      for (let offset = 0; offset < size;) {
        const length = Math.min(CHUNK_SIZE, size - offset)
        const data = await source.read({ from: offset, length })
        if (data.size <= 0 || data.size > length) throw new Error("远端文件读取不完整")
        await FileManager.appendData(partial, data)
        offset += data.size
        onProgress?.(offset, size)
      }
    } finally {
      await source.close()
    }

    if ((await FileManager.stat(partial)).size !== size) throw new Error("本机文件大小校验失败")
    const { path } = await writeToUniquePath(Path.join(localDirectory, name), target => FileManager.rename(partial, target))
    return path
  } finally {
    await FileManager.remove(staging).catch(() => {})
  }
}

function uploadTarget(directory: string, name: string): string {
  if (/^\/?[a-z]:\//i.test(directory) &&
    (/[:*?"<>|]|[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))) {
    throw new Error("目标 Windows 目录不支持此文件名")
  }
  return sftpPath(directory, name)
}

export async function renameSftpItem(sftp: SFTPClient, path: string, name: string): Promise<void> {
  const directory = sftpParent(path)
  if (!directory || await sftp.getRealPath(path) !== path) throw new Error("远端文件路径已变化，请刷新目录")
  const target = uploadTarget(directory, name)
  if (path === target) return
  const currentName = Path.basename(path)
  const entries = await sftp.readDirectory(directory)
  if (entries.some(entry => entry.filename !== currentName && entry.filename.toLowerCase() === name.toLowerCase())) {
    throw new Error("目标目录已有同名项目")
  }
  await sftp.rename(path, target)
}

async function publishUpload(sftp: SFTPClient, temporary: string, directory: string, name: string): Promise<void> {
  const target = uploadTarget(directory, name)
  const entries = await sftp.readDirectory(directory)
  if (entries.some(entry => entry.filename.toLowerCase() === name.toLowerCase())) throw new Error("目标目录已有同名项目")
  await sftp.rename(temporary, target)
}

export async function uploadSftpFile(
  sftp: SFTPClient,
  directory: string,
  localPath: string,
  onProgress?: (written: number, total: number) => void,
): Promise<void> {
  const name = Path.basename(localPath)
  uploadTarget(directory, name)
  const partial = sftpPath(directory, `.filestore-${UUID.string()}.part`)
  let input: Awaited<ReturnType<typeof import("node:fs/promises").open>> | undefined
  let localStaging: string | undefined
  let staged = false
  let stage = "读取本机文件"
  try {
    const stat = await FileManager.stat(localPath)
    if (!await FileManager.isFile(localPath) || !Number.isSafeInteger(stat.size) || stat.size < 0) {
      throw new Error("无法读取普通文件的大小")
    }
    const size = stat.size
    onProgress?.(0, size)
    const contents = size > 0 && size <= CHUNK_SIZE ? await FileManager.readAsData(localPath) : undefined
    if (contents && contents.size !== size) throw new Error("本机文件读取不完整")
    if (size > CHUNK_SIZE) {
      const { open } = require("node:fs/promises") as typeof import("node:fs/promises")
      try {
        input = await open(localPath, "r")
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code
        if (code !== "EACCES" && code !== "EPERM" && code !== "ENOENT") throw error
        // 外部书签由 FileManager 管理，兼容层无法直接打开时先复制到脚本临时区。
        localStaging = Path.join(FileManager.temporaryDirectory, `filestore-upload-${UUID.string()}`)
        await FileManager.createDirectory(localStaging)
        const copy = Path.join(localStaging, name)
        await FileManager.copyFile(localPath, copy)
        input = await open(copy, "r")
      }
    }

    stage = "创建远端临时文件"
    const output = await sftp.openFile(partial, ["write", "create", "forceCreate"])
    staged = true
    try {
      if (contents) {
        stage = "写入远端文件"
        await output.write(contents, 0)
        onProgress?.(size, size)
      } else if (input) {
        const buffer = new Uint8Array(CHUNK_SIZE)
        for (let offset = 0; offset < size;) {
          stage = "读取本机文件"
          const length = Math.min(buffer.length, size - offset)
          const { bytesRead, buffer: readBuffer } = await input.read(buffer, 0, length, offset)
          if (bytesRead <= 0 || bytesRead > length || bytesRead > readBuffer.byteLength) {
            throw new Error("本机文件读取不完整")
          }
          const data = Data.fromUint8Array(new Uint8Array(readBuffer.subarray(0, bytesRead)))
          if (!data || data.size !== bytesRead) throw new Error("本机文件数据转换失败")
          stage = "写入远端文件"
          await output.write(data, offset)
          offset += bytesRead
          onProgress?.(offset, size)
        }
      } else {
        onProgress?.(0, 0)
      }
    } catch (error) {
      await output.close().catch(() => {})
      throw error
    }
    stage = "关闭远端文件"
    await output.close()
    stage = "校验文件"
    if ((await sftp.getAttributes(partial)).size !== size) throw new Error("远端文件大小校验失败")
    const latest = await FileManager.stat(localPath)
    if (latest.size !== size || latest.modificationDate !== stat.modificationDate) throw new Error("本机文件在上传过程中发生变化")
    stage = "保存远端文件"
    await publishUpload(sftp, partial, directory, name)
    staged = false
  } catch (error) {
    throw new Error(`${stage}：${error instanceof Error ? error.message : String(error)}`)
  } finally {
    await input?.close().catch(() => {})
    if (localStaging) await FileManager.remove(localStaging).catch(() => {})
    if (staged) await sftp.remove(partial).catch(() => {})
  }
}

async function measureUploadSource(source: string): Promise<number> {
  if (await FileManager.isLink(source)) throw new Error("无法传输符号链接")
  if (await FileManager.isDirectory(source)) {
    let total = 0
    for (const entry of await FileManager.readDirectory(source)) {
      total += await measureUploadSource(Path.join(source, Path.basename(entry)))
    }
    return total
  }
  const stat = await FileManager.stat(source)
  if (!await FileManager.isFile(source) || !Number.isSafeInteger(stat.size) || stat.size < 0) {
    throw new Error("无法读取普通文件的大小")
  }
  return stat.size
}

export async function uploadSftpItem(
  sftp: SFTPClient,
  directory: string,
  source: string,
  onProgress?: (written: number, total: number) => void,
): Promise<void> {
  if (await FileManager.isLink(source)) throw new Error("无法传输符号链接")
  if (!await FileManager.isDirectory(source)) {
    await uploadSftpFile(sftp, directory, source, onProgress)
    return
  }

  const name = Path.basename(source)
  uploadTarget(directory, name)
  const total = await measureUploadSource(source)
  let completed = 0
  onProgress?.(0, total)
  const staging = sftpPath(directory, `.filestore-${UUID.string()}`)
  const cleanup: (() => Promise<void>)[] = []
  const copyTree = async (local: string, remote: string) => {
    await sftp.createDirectory(remote)
    cleanup.push(() => sftp.removeDirectory(remote))
    for (const entry of await FileManager.readDirectory(local)) {
      const childName = Path.basename(entry)
      const child = Path.join(local, childName)
      const target = uploadTarget(remote, childName)
      if (await FileManager.isLink(child)) throw new Error(`无法传输符号链接「${childName}」`)
      if (await FileManager.isDirectory(child)) {
        await copyTree(child, target)
      } else {
        let fileWritten = 0
        await uploadSftpFile(sftp, remote, child, written => {
          fileWritten = written
          onProgress?.(completed + written, total)
        })
        completed += fileWritten
        onProgress?.(completed, total)
        cleanup.push(() => sftp.remove(target))
      }
    }
  }

  try {
    await copyTree(source, staging)
    onProgress?.(total, total)
    await publishUpload(sftp, staging, directory, name)
  } catch (error) {
    for (const remove of cleanup.reverse()) await remove().catch(() => {})
    throw error
  }
}

export async function downloadSftpDirectory(
  sftp: SFTPClient,
  source: string,
  name: string,
  destination: string,
  onProgress?: (written: number, total?: number) => void,
): Promise<string> {
  if (!safeSftpName(name) || !await FileManager.isDirectory(destination)) throw new Error("目标本机目录不可用")
  const staging = Path.join(destination, `.filestore-${UUID.string()}`)
  await FileManager.createDirectory(staging)
  let written = 0
  const copyTree = async (remote: string, local: string) => {
    if (await sftp.getRealPath(remote) !== remote) throw new Error("远端文件路径已变化，请刷新目录")
    await FileManager.createDirectory(local)
    for (const entry of await sftp.readDirectory(remote)) {
      const child = entry.filename
      if (child === "." || child === "..") continue
      const remotePath = sftpPath(remote, child)
      const kind = sftpEntryKind(entry)
      if (!kind) throw new Error(`无法传输「${child}」的文件类型`)
      if (kind === "directory") {
        await copyTree(remotePath, Path.join(local, child))
      } else {
        if (await sftp.getRealPath(remotePath) !== remotePath) throw new Error("远端文件路径已变化，请刷新目录")
        let fileWritten = 0
        await downloadSftpFile(sftp, remotePath, child, local, bytes => {
          fileWritten = bytes
          onProgress?.(written + bytes)
        })
        written += fileWritten
      }
    }
  }

  try {
    const partial = Path.join(staging, name)
    await copyTree(source, partial)
    onProgress?.(written, written)
    const { path } = await writeToUniquePath(Path.join(destination, name), target => FileManager.rename(partial, target))
    return path
  } finally {
    await FileManager.remove(staging).catch(() => {})
  }
}
