import { tr } from "../../core/i18n";
import { api } from "../runtime"
import type { DeviceSession } from "rsd-sdk"
import { ensureAfcDir } from "./afc"
import {
  createBenchmarkVerifier,
  type BenchmarkDataVerifier,
  type FileVerifyEngine,
} from "./fileVerify"

export interface BenchmarkProgress {
  phase: "upload" | "download" | "cleanup"
  transferred: number
  total: number
}

export interface BenchmarkResult {
  label: string
  totalBytes: number
  uploadMBps: number
  uploadSeconds: number
  uploadCloseMs: number
  downloadMBps: number
  downloadSeconds: number
  verified: boolean
  verifyEngine?: FileVerifyEngine
  localReadMs?: number
  verifyMs?: number
}

export interface PreparedTestFile {
  tempPath: string
  name: string
  byteLength: number
}

export interface FileBenchmarkSource {
  name: string
  size: number
  readChunksWithData: (
    maxChunkBytes: number,
    consume: (chunk: Uint8Array, nativeData?: Data) => Promise<void>,
  ) => Promise<void>
  getReadMs?: () => number
}

const MB = 1024 * 1024
const BENCH_EXCHANGE_TIMEOUT_MS = 60_000

function makePatternBlock(size: number): Uint8Array {
  const block = new Uint8Array(size)
  const view = new DataView(block.buffer)
  for (let i = 0; i + 4 <= size; i += 4) {
    const word = Math.imul((i >>> 2) ^ 0x9e3779b9, 0x85ebca6b)
    view.setUint32(i, (word ^ (word >>> 13)) >>> 0, true)
  }
  return block
}

function createProgressEmitter(onProgress?: (progress: BenchmarkProgress) => void) {
  let lastReport = 0
  return (progress: BenchmarkProgress, force = false) => {
    const now = Date.now()
    if (force || now - lastReport >= 200) {
      lastReport = now
      onProgress?.(progress)
    }
  }
}

function extractFileName(filePath: string): string {
  const parts = filePath.split(/[\\/]+/).filter(part => part.length > 0)
  return parts.length > 0 ? parts[parts.length - 1] : tr("测试文件")
}

function joinTempPath(baseDir: string, fileName: string): string {
  const trimmed = baseDir.replace(/\/+$/, "")
  const clean = fileName.replace(/^\/+/, "")
  return `${trimmed}/${clean}`
}

/**
 * 将文件选择器选中的外部路径零内存拷贝复制到临时目录，避免大文件 `readAsDataSync` 引发 OOM。
 */
export async function preparePickedTestFile(pickedPath: string): Promise<PreparedTestFile> {
  if (!pickedPath) throw new Error(tr("未选择任何文件。"))
  if (
    typeof FileManager.isFileStoredIniCloud === "function"
    && FileManager.isFileStoredIniCloud(pickedPath)
    && typeof FileManager.isiCloudFileDownloaded === "function"
    && !FileManager.isiCloudFileDownloaded(pickedPath)
  ) {
    const downloaded = await FileManager.downloadFileFromiCloud(pickedPath)
    if (!downloaded) throw new Error(tr("从 iCloud 下载所选文件失败。"))
  }

  const uniqueName = `toolbox_pick_${Date.now()}_${Math.random().toString(16).slice(2, 8)}.bin`
  const tempPath = joinTempPath(FileManager.temporaryDirectory, uniqueName)
  let copied = false
  try {
    await FileManager.copyFile(pickedPath, tempPath)
    copied = true
    const info = await FileManager.stat(tempPath)
    if (info.type === "directory" || !Number.isSafeInteger(info.size) || info.size <= 0) {
      throw new Error(tr("所选文件为空或不是有效普通文件。"))
    }
    return {
      tempPath,
      name: extractFileName(pickedPath),
      byteLength: info.size,
    }
  } catch (error) {
    if (copied) await removeTempTestFile(tempPath)
    throw error
  }
}

export async function removeTempTestFile(tempPath?: string | null): Promise<void> {
  if (!tempPath) return
  try {
    if (typeof FileManager !== "undefined" && typeof FileManager.remove === "function") {
      await FileManager.remove(tempPath)
    }
  } catch {
    // 忽略清理失败
  }
}

/** 按 1 MiB 边界通过 Scripting 原生 `FileEntity` 流式读取，全程常驻 JS 内存不超过单块上限。 */
export function createLocalFileSource(
  filePath: string,
  expectedSize: number,
  name = extractFileName(filePath),
): FileBenchmarkSource {
  if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0) {
    throw new Error(tr("所选文件大小无效，无法进行流式测速。"))
  }
  let readMs = 0
  return {
    name,
    size: expectedSize,
    getReadMs: () => readMs,
    async readChunksWithData(maxChunkBytes, consume) {
      readMs = 0
      const chunkCap = Math.min(maxChunkBytes, api.AFC_MAX_TRANSFER)
      if (typeof FileEntity !== "undefined" && typeof FileEntity.openForReading === "function") {
        const entity = FileEntity.openForReading(filePath)
        let readTotal = 0
        try {
          while (readTotal < expectedSize) {
            const wanted = Math.min(chunkCap, expectedSize - readTotal)
            const t0 = Date.now()
            const data = entity.read(wanted)
            const bytes = data ? data.toUint8Array() : null
            readMs += Math.max(0, Date.now() - t0)
            if (!data || !bytes || bytes.length === 0) break
            readTotal += bytes.length
            await consume(bytes, data)
          }
          if (readTotal !== expectedSize) {
            throw new Error(tr("本地文件读取提前结束（期望 {0} B，实际 {1} B）", expectedSize, readTotal))
          }
        } finally {
          try { entity.close() } catch {}
        }
        return
      }

      const fileData = (typeof Data !== "undefined" && typeof Data.fromFile === "function" ? Data.fromFile(filePath) : null)
        ?? FileManager.readAsDataSync(filePath)
      if (!fileData || fileData.size !== expectedSize) {
        throw new Error(tr("无法按预期长度读取本地文件。"))
      }
      for (let offset = 0; offset < expectedSize; offset += chunkCap) {
        const end = Math.min(offset + chunkCap, expectedSize)
        const t0 = Date.now()
        const slice = fileData.slice(offset, end)
        const bytes = slice.toUint8Array()
        readMs += Math.max(0, Date.now() - t0)
        if (!bytes || bytes.length !== end - offset) {
          throw new Error(tr("读取文件分片失败（{0}..{1}）", offset, end))
        }
        await consume(bytes, slice)
      }
    },
  }
}

interface TransferSpec {
  label: string
  afcLabel: string
  remotePrefix: string
  totalBytes: number
  source: Pick<FileBenchmarkSource, "readChunksWithData" | "getReadMs">
  verifier: BenchmarkDataVerifier
  includeLocalReadMs: boolean
  includeVerifyMetrics: boolean
}

async function executeAfcBenchmark(
  session: DeviceSession,
  spec: TransferSpec,
  onProgress?: (progress: BenchmarkProgress) => void,
): Promise<BenchmarkResult> {
  const { totalBytes, verifier } = spec
  const emitProgress = createProgressEmitter(onProgress)
  const remotePath = `/PublicStaging/${spec.remotePrefix}_${crypto.randomUUID()}.bin`

  const afc = await api.AfcClient.open(session, { label: spec.afcLabel })
  let created = false
  try {
    await ensureAfcDir(afc, "/PublicStaging")

    // 1. 流水线上行（1 MiB × 4 窗口 + rsd-sdk@0.1.3 空闲看门狗）
    let handle = await afc.open(remotePath, api.AFC_MODE.Wr)
    created = true
    emitProgress({ phase: "upload", transferred: 0, total: totalBytes }, true)
    const t0 = Date.now()
    let uploaded = 0
    await afc.writePipelinedChunks(
      handle,
      (maxChunkBytes, consume) => spec.source.readChunksWithData(maxChunkBytes, async (chunk, nativeData) => {
        verifier.recordUploadChunk(chunk, nativeData)
        await consume(chunk)
        uploaded += chunk.length
        emitProgress({ phase: "upload", transferred: uploaded, total: totalBytes })
      }),
      api.AFC_WRITE_WINDOW,
      BENCH_EXCHANGE_TIMEOUT_MS,
    )
    verifier.finishUpload(uploaded)
    const tCloseStart = Date.now()
    await afc.closeHandle(handle)
    const uploadCloseMs = Date.now() - tCloseStart
    const uploadSeconds = Math.max((Date.now() - t0) / 1000, 0.001)

    // 2. 流水线下行 + 完整性校验
    handle = await afc.open(remotePath, api.AFC_MODE.RdOnly)
    emitProgress({ phase: "download", transferred: 0, total: totalBytes }, true)
    const t1 = Date.now()
    let downloaded = 0
    await afc.readPipelined(
      handle,
      totalBytes,
      chunk => {
        verifier.verifyChunk(chunk)
        downloaded += chunk.length
        emitProgress({ phase: "download", transferred: downloaded, total: totalBytes })
      },
      api.AFC_READ_WINDOW,
    )
    verifier.finish(downloaded)
    if ((await afc.readFile(handle, 1)).length > 0) {
      throw new Error(tr("回读文件长度超出预期"))
    }
    await afc.closeHandle(handle)
    const downloadSeconds = Math.max((Date.now() - t1) / 1000, 0.001)

    emitProgress({ phase: "cleanup", transferred: totalBytes, total: totalBytes }, true)
    await afc.removePath(remotePath)
    created = false

    const sizeMB = totalBytes / MB
    const localReadMs = spec.includeLocalReadMs ? spec.source.getReadMs?.() : undefined
    return {
      label: spec.label,
      totalBytes,
      uploadMBps: sizeMB / uploadSeconds,
      uploadSeconds,
      uploadCloseMs,
      downloadMBps: sizeMB / downloadSeconds,
      downloadSeconds,
      verified: true,
      ...(spec.includeVerifyMetrics
        ? { verifyEngine: verifier.engine, verifyMs: verifier.getVerifyMs() }
        : {}),
      ...(localReadMs !== undefined ? { localReadMs } : {}),
    }
  } finally {
    verifier.close()
    if (created) {
      try { await afc.removePath(remotePath) } catch { /* ignore cleanup error */ }
    }
    await afc.close()
  }
}

export function runFileBenchmark(
  session: DeviceSession,
  input: PreparedTestFile | FileBenchmarkSource,
  onProgress?: (progress: BenchmarkProgress) => void,
  verifierOverride?: BenchmarkDataVerifier,
): Promise<BenchmarkResult> {
  const source: FileBenchmarkSource = "tempPath" in input
    ? createLocalFileSource(input.tempPath, input.byteLength, input.name)
    : input
  if (source.size <= 0) throw new Error(tr("所选文件为空，无法测速。"))

  const verifier = verifierOverride ?? createBenchmarkVerifier(source.size)
  return executeAfcBenchmark(
    session,
    {
      label: source.name,
      afcLabel: "device-toolbox-file-bench",
      remotePrefix: "toolbox_file",
      totalBytes: source.size,
      source,
      verifier,
      includeLocalReadMs: true,
      includeVerifyMetrics: true,
    },
    onProgress,
  )
}

export function runTunnelBenchmark(
  session: DeviceSession,
  sizeMB: number,
  onProgress?: (progress: BenchmarkProgress) => void,
): Promise<BenchmarkResult> {
  const totalBytes = sizeMB * MB
  const pattern = makePatternBlock(api.AFC_MAX_TRANSFER)
  const verifier = createBenchmarkVerifier(totalBytes)
  return executeAfcBenchmark(
    session,
    {
      label: tr("合成数据 {0} MB", sizeMB),
      afcLabel: "device-toolbox-bench",
      remotePrefix: "toolbox_bench",
      totalBytes,
      source: {
        async readChunksWithData(maxChunkBytes, consume) {
          const chunkCap = Math.min(maxChunkBytes, pattern.length)
          let remaining = totalBytes
          while (remaining > 0) {
            const count = Math.min(chunkCap, remaining)
            remaining -= count
            await consume(count === pattern.length ? pattern : pattern.subarray(0, count))
          }
        },
      },
      verifier,
      includeLocalReadMs: false,
      includeVerifyMetrics: true,
    },
    onProgress,
  )
}
