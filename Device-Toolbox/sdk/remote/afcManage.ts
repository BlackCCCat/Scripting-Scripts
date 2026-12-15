import { tr } from "../../core/i18n";
import { api } from "../runtime"
import type { ContainerScope, AfcFileInfo, DeviceSession, AfcClient } from "rsd-sdk"
import { ensureAfcDir } from "./afc"
import { createLocalFileSource, preparePickedTestFile, removeTempTestFile } from "./benchmark"

export type AfcTarget =
  | { kind: "afc" }
  | { kind: "housearrest"; bundleId: string; scope: ContainerScope }

export interface RemoteFilePreview {
  remotePath: string
  info: AfcFileInfo
  truncated: boolean
  utf8Text: string | null
  hexDump: string
}

const DEFAULT_PREVIEW_CAP = 64 * 1024
const DEFAULT_DOWNLOAD_CAP = 64 * 1024 * 1024
const TEXT_DECODER = new TextDecoder("utf-8", { fatal: false })

export function formatHexDump(bytes: Uint8Array, maxBytes = 1024): string {
  const slice = bytes.subarray(0, Math.min(bytes.length, maxBytes))
  const lines: string[] = []
  for (let offset = 0; offset < slice.length; offset += 16) {
    const row = slice.subarray(offset, Math.min(offset + 16, slice.length))
    const hexParts = Array.from(row, b => b.toString(16).padStart(2, "0"))
    const paddedHex = hexParts.join(" ").padEnd(16 * 3 - 1, " ")
    const ascii = Array.from(row, b => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ".")).join("")
    lines.push(`${offset.toString(16).padStart(6, "0")}  ${paddedHex}  |${ascii}|`)
  }
  if (bytes.length > slice.length) {
    lines.push(tr("...（已省略后续 {0} 字节）", bytes.length - slice.length))
  }
  return lines.join("\n")
}

function tryDecodeReadableText(bytes: Uint8Array): string | null {
  if (bytes.length === 0) return ""
  let controlCount = 0
  const sampleLen = Math.min(bytes.length, 4096)
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i]
    if (b === 0) return null
    if (b < 0x09 || (b > 0x0d && b < 0x20)) controlCount++
  }
  if (controlCount / sampleLen > 0.08) return null
  return TEXT_DECODER.decode(bytes)
}

export async function withAfcTarget<T>(
  session: DeviceSession,
  target: AfcTarget,
  work: (afc: AfcClient) => Promise<T>,
): Promise<T> {
  if (target.kind === "afc") {
    const afc = await api.AfcClient.open(session, { label: "device-toolbox" })
    try {
      return await work(afc)
    } finally {
      await afc.close()
    }
  }
  return await api.withAppContainer(session, target.bundleId, target.scope, work, { label: "device-toolbox" })
}

export async function createRemoteDirectory(
  session: DeviceSession,
  target: AfcTarget,
  parentDir: string,
  folderName: string,
): Promise<string> {
  const cleanName = folderName.trim().replace(/[\\/]+/g, "")
  if (!cleanName || cleanName === "." || cleanName === "..") {
    throw new Error(tr("文件夹名称无效。"))
  }
  const remoteDir = api.joinRemote(parentDir, cleanName)
  await withAfcTarget(session, target, async afc => {
    await ensureAfcDir(afc, remoteDir)
  })
  return remoteDir
}

export async function renameRemoteEntry(
  session: DeviceSession,
  target: AfcTarget,
  fromPath: string,
  newNameOrPath: string,
): Promise<string> {
  const trimmed = newNameOrPath.trim()
  if (!trimmed || trimmed === "." || trimmed === "..") {
    throw new Error(tr("目标名称无效。"))
  }
  const lastSlash = fromPath.lastIndexOf("/")
  const parent = lastSlash > 0 ? fromPath.slice(0, lastSlash) : "/"
  const toPath = trimmed.startsWith("/") ? trimmed : api.joinRemote(parent, trimmed)
  if (toPath === fromPath) return toPath
  await withAfcTarget(session, target, async afc => {
    await afc.rename(fromPath, toPath)
  })
  return toPath
}

export async function deleteRemoteEntry(
  session: DeviceSession,
  target: AfcTarget,
  remotePath: string,
  recursive: boolean,
): Promise<void> {
  if (remotePath === "/" || !remotePath) {
    throw new Error(tr("不能删除根目录。"))
  }
  await withAfcTarget(session, target, async afc => {
    if (recursive) {
      await afc.removePathAndContents(remotePath)
    } else {
      await afc.removePath(remotePath)
    }
  })
}

export async function uploadToRemote(
  session: DeviceSession,
  target: AfcTarget,
  parentDir: string,
  input: { pickedPath?: string; fileName?: string; bytes?: Uint8Array },
  onProgress?: (sent: number, total: number) => void,
): Promise<{ remotePath: string; bytes: number }> {
  let tempPath: string | null = null
  let fileName = input.fileName?.trim() || "upload.bin"
  let totalBytes = input.bytes?.length ?? 0

  try {
    if (!input.bytes) {
      if (!input.pickedPath) throw new Error(tr("未选择要上传的文件。"))
      const prepared = await preparePickedTestFile(input.pickedPath)
      tempPath = prepared.tempPath
      fileName = input.fileName?.trim() || prepared.name
      totalBytes = prepared.byteLength
    }

    const remotePath = api.joinRemote(parentDir, fileName.replace(/[\\/]+/g, "_"))
    await withAfcTarget(session, target, async afc => {
      if (input.bytes) {
        await afc.uploadBytes(remotePath, input.bytes, {
          writeWindow: api.AFC_WRITE_WINDOW,
          onProgress,
        })
        return
      }
      if (!tempPath) return
      const source = createLocalFileSource(tempPath, totalBytes, fileName)
      const handle = await afc.open(remotePath, api.AFC_MODE.WrOnly)
      try {
        let sent = 0
        await afc.writePipelinedChunks(
          handle,
          async (chunkSize, consume) => {
            await source.readChunksWithData(chunkSize, async chunk => {
              await consume(chunk)
              sent += chunk.length
              onProgress?.(sent, totalBytes)
            })
          },
          api.AFC_WRITE_WINDOW,
          120_000,
        )
      } finally {
        await afc.closeHandle(handle)
      }
    })
    return { remotePath, bytes: totalBytes }
  } finally {
    await removeTempTestFile(tempPath)
  }
}

export async function previewRemoteFile(
  session: DeviceSession,
  target: AfcTarget,
  remotePath: string,
  maxPreviewBytes = DEFAULT_PREVIEW_CAP,
): Promise<RemoteFilePreview> {
  return await withAfcTarget(session, target, async afc => {
    const info = await afc.info(remotePath)
    if (info.kind === "S_IFDIR") {
      throw new Error(tr("不能直接预览目录。"))
    }
    const wantBytes = Math.min(Math.max(0, info.size), maxPreviewBytes)
    if (wantBytes === 0) {
      return {
        remotePath,
        info,
        truncated: false,
        utf8Text: "",
        hexDump: tr("(空文件 0 字节)"),
      }
    }

    const handle = await afc.open(remotePath, api.AFC_MODE.RdOnly)
    const chunks: Uint8Array[] = []
    let received = 0
    try {
      while (received < wantBytes) {
        const piece = await afc.readFile(handle, Math.min(api.AFC_MAX_TRANSFER, wantBytes - received))
        if (piece.length === 0) break
        chunks.push(piece)
        received += piece.length
      }
    } finally {
      await afc.closeHandle(handle)
    }

    const bytes = new Uint8Array(received)
    let cursor = 0
    for (const chunk of chunks) {
      bytes.set(chunk, cursor)
      cursor += chunk.length
    }

    return {
      remotePath,
      info,
      truncated: info.size > wantBytes,
      utf8Text: tryDecodeReadableText(bytes),
      hexDump: formatHexDump(bytes),
    }
  })
}

export async function downloadRemoteBytes(
  session: DeviceSession,
  target: AfcTarget,
  remotePath: string,
  maxBytes = DEFAULT_DOWNLOAD_CAP,
  onProgress?: (received: number, total: number) => void,
): Promise<Uint8Array> {
  return await withAfcTarget(session, target, afc =>
    afc.readWholeFile(remotePath, maxBytes, {
      readWindow: api.AFC_READ_WINDOW,
      onProgress,
    }),
  )
}
