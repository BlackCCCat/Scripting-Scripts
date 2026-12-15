import { tr } from "../../core/i18n";
import { api } from "../runtime"

export type FileVerifyEngine = "sha256" | "spot"

export interface BenchmarkDataVerifier {
  readonly engine: FileVerifyEngine
  recordUploadChunk(bytes: Uint8Array, nativeData?: Data): void
  finishUpload(totalUploaded: number): void
  verifyChunk(actual: Uint8Array): void
  finish(totalDownloaded: number): void
  getVerifyMs(): number
  close(): void
}

interface ScriptingCryptoSha256 {
  sha256(data: Data): Data
}

function getScriptingCrypto(): ScriptingCryptoSha256 | undefined {
  const candidate = (globalThis as { Crypto?: { sha256?: unknown } }).Crypto
  return candidate && typeof candidate.sha256 === "function"
    ? (candidate as ScriptingCryptoSha256)
    : undefined
}

export function hasNativeSha256(): boolean {
  return Boolean(
    getScriptingCrypto()
    && typeof Data !== "undefined"
    && typeof Data.fromUint8Array === "function",
  )
}

function defaultNativeSha256(bytes: Uint8Array, nativeData?: Data): string {
  const cryptoApi = getScriptingCrypto()
  if (!cryptoApi || typeof Data === "undefined" || typeof Data.fromUint8Array !== "function") {
    throw new api.RsdError("UNSUPPORTED_RUNTIME", tr("原生 SHA-256 校验不可用"), { stage: "benchmark-data" })
  }
  const data = nativeData ?? Data.fromUint8Array(bytes)
  if (!data) {
    throw new api.RsdError("UNSUPPORTED_RUNTIME", tr("无法构造原生 Data 进行 SHA-256 计算"), { stage: "benchmark-data" })
  }
  return cryptoApi.sha256(data).toHexString()
}

class BlockAccumulator {
  private buf: Uint8Array | undefined
  private carryLen = 0

  constructor(private readonly maxBufSize: number, private readonly blockSize: number) {}

  push(bytes: Uint8Array, onBlock: (block: Uint8Array, nativeData?: Data) => void, nativeData?: Data): void {
    if (this.carryLen === 0 && bytes.length === this.blockSize) {
      onBlock(bytes, nativeData)
      return
    }
    let offset = 0
    while (offset < bytes.length) {
      if (this.carryLen === 0 && bytes.length - offset >= this.blockSize) {
        onBlock(bytes.subarray(offset, offset + this.blockSize))
        offset += this.blockSize
        continue
      }
      if (!this.buf) this.buf = new Uint8Array(Math.min(this.blockSize, this.maxBufSize))
      const copyCount = Math.min(this.blockSize - this.carryLen, bytes.length - offset)
      this.buf.set(bytes.subarray(offset, offset + copyCount), this.carryLen)
      this.carryLen += copyCount
      offset += copyCount
      if (this.carryLen === this.blockSize) {
        onBlock(this.buf)
        this.carryLen = 0
      }
    }
  }

  flush(onBlock: (block: Uint8Array) => void): void {
    if (this.carryLen > 0 && this.buf) {
      onBlock(this.buf.subarray(0, this.carryLen))
      this.carryLen = 0
    }
  }

  reset(): void {
    this.carryLen = 0
    this.buf = undefined
  }
}

/** 分块原生 SHA-256 全文件校验器：上行边读边算摘要，下行按同分块尺寸逐块核对。 */
export class NativeSha256Verifier implements BenchmarkDataVerifier {
  readonly engine: FileVerifyEngine = "sha256"
  private readonly expectedHashes: string[] = []
  private readonly uploadAcc: BlockAccumulator
  private readonly downloadAcc: BlockAccumulator
  private uploadedBytes = 0
  private uploadFinalized = false
  private verifiedBytes = 0
  private blockIndex = 0
  private verifyMs = 0
  private closed = false

  constructor(
    private readonly expectedSize: number,
    private readonly now: () => number = () => Date.now(),
    blockSize = api.AFC_MAX_TRANSFER,
    private readonly hashBlock: (bytes: Uint8Array, nativeData?: Data) => string = defaultNativeSha256,
  ) {
    if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0) {
      throw new api.RsdError("INVALID_ARGUMENT", tr("待校验文件大小必须为正整数"), { stage: "benchmark-file" })
    }
    if (!Number.isSafeInteger(blockSize) || blockSize <= 0) {
      throw new api.RsdError("INVALID_ARGUMENT", tr("分块大小必须为正整数"), { stage: "benchmark-file" })
    }
    this.uploadAcc = new BlockAccumulator(expectedSize, blockSize)
    this.downloadAcc = new BlockAccumulator(expectedSize, blockSize)
  }

  private hashTimed(bytes: Uint8Array, nativeData?: Data): string {
    const t0 = this.now()
    const digest = this.hashBlock(bytes, nativeData)
    this.verifyMs += Math.max(0, this.now() - t0)
    return digest
  }

  recordUploadChunk(bytes: Uint8Array, nativeData?: Data): void {
    if (this.closed || this.uploadFinalized) {
      throw new api.RsdError("INVALID_ARGUMENT", tr("上行校验已完成，不能继续追加分块"), { stage: "benchmark-file" })
    }
    if (bytes.length === 0) return
    if (this.uploadedBytes + bytes.length > this.expectedSize) {
      throw new api.RsdError("PROTOCOL", tr("上行数据超出预期文件大小"), { stage: "benchmark-file" })
    }
    this.uploadedBytes += bytes.length
    this.uploadAcc.push(bytes, (block, native) => {
      this.expectedHashes.push(this.hashTimed(block, native))
    }, nativeData)
  }

  finishUpload(totalUploaded: number): void {
    if (this.closed) throw new api.RsdError("CLOSED", tr("校验器已关闭"), { stage: "benchmark-file" })
    if (totalUploaded !== this.expectedSize || this.uploadedBytes !== this.expectedSize) {
      throw new api.RsdError("EOF", tr("本地文件提前结束（期望 {0} B，实际 {1} B）", this.expectedSize, totalUploaded), { stage: "benchmark-file" })
    }
    this.uploadAcc.flush(block => {
      this.expectedHashes.push(this.hashTimed(block))
    })
    this.uploadAcc.reset()
    this.uploadFinalized = true
  }

  verifyChunk(actual: Uint8Array): void {
    if (!this.uploadFinalized) {
      throw new api.RsdError("INVALID_ARGUMENT", tr("尚未完成上行哈希计算"), { stage: "benchmark-data" })
    }
    if (actual.length === 0) return
    if (this.verifiedBytes + actual.length > this.expectedSize) {
      throw new api.RsdError("PROTOCOL", tr("下行数据超出原文件长度"), { stage: "benchmark-data" })
    }
    this.downloadAcc.push(actual, block => {
      if (this.blockIndex >= this.expectedHashes.length) {
        throw new api.RsdError("PROTOCOL", tr("下行数据超出原文件长度"), { stage: "benchmark-data" })
      }
      const actualDigest = this.hashTimed(block)
      if (actualDigest !== this.expectedHashes[this.blockIndex]) {
        throw new api.RsdError("PROTOCOL", tr("下行第 {0} 块 SHA-256 校验不一致", this.blockIndex + 1), { stage: "benchmark-data" })
      }
      this.blockIndex += 1
    })
    this.verifiedBytes += actual.length
  }

  finish(totalDownloaded: number): void {
    if (!this.uploadFinalized) {
      throw new api.RsdError("INVALID_ARGUMENT", tr("尚未完成上行哈希计算"), { stage: "benchmark-data" })
    }
    if (totalDownloaded !== this.expectedSize || this.verifiedBytes !== this.expectedSize) {
      throw new api.RsdError("EOF", tr("回读长度异常：期望 {0} B，实际 {1} B", this.expectedSize, totalDownloaded), { stage: "benchmark-data" })
    }
    this.downloadAcc.flush(block => {
      if (this.blockIndex >= this.expectedHashes.length) {
        throw new api.RsdError("PROTOCOL", tr("下行数据超出原文件长度"), { stage: "benchmark-data" })
      }
      const actualDigest = this.hashTimed(block)
      if (actualDigest !== this.expectedHashes[this.blockIndex]) {
        throw new api.RsdError("PROTOCOL", tr("下行尾块 SHA-256 校验不一致"), { stage: "benchmark-data" })
      }
      this.blockIndex += 1
    })
    if (this.blockIndex !== this.expectedHashes.length) {
      throw new api.RsdError("EOF", tr("下行校验未覆盖全部分块"), { stage: "benchmark-data" })
    }
  }

  getVerifyMs(): number {
    return this.verifyMs
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.uploadAcc.reset()
    this.downloadAcc.reset()
    this.expectedHashes.length = 0
  }
}

interface SpotSamplePoint {
  offset: number
  byte: number
}

/** 流式字节抽样校验器：在无原生 SHA-256 时低内存校验每段的首/中/尾字节及精确总长。 */
export class SpotCheckVerifier implements BenchmarkDataVerifier {
  readonly engine: FileVerifyEngine = "spot"
  private readonly samples: SpotSamplePoint[] = []
  private uploadedBytes = 0
  private uploadFinalized = false
  private downloadedBytes = 0
  private sampleIndex = 0
  private verifyMs = 0

  constructor(
    private readonly expectedSize: number,
    private readonly now: () => number = () => Date.now(),
  ) {
    if (!Number.isSafeInteger(expectedSize) || expectedSize <= 0) {
      throw new api.RsdError("INVALID_ARGUMENT", tr("待校验文件大小必须为正整数"), { stage: "benchmark-file" })
    }
  }

  recordUploadChunk(bytes: Uint8Array): void {
    if (this.uploadFinalized) {
      throw new api.RsdError("INVALID_ARGUMENT", tr("上行抽样已结束"), { stage: "benchmark-file" })
    }
    if (bytes.length === 0) return
    const t0 = this.now()
    const baseOffset = this.uploadedBytes
    let lastPos = -1
    for (const pos of [0, bytes.length >>> 1, bytes.length - 1]) {
      if (pos > lastPos) {
        this.samples.push({ offset: baseOffset + pos, byte: bytes[pos] })
        lastPos = pos
      }
    }
    this.uploadedBytes += bytes.length
    this.verifyMs += Math.max(0, this.now() - t0)
    if (this.uploadedBytes > this.expectedSize) {
      throw new api.RsdError("PROTOCOL", tr("上行数据超出预期文件大小"), { stage: "benchmark-file" })
    }
  }

  finishUpload(totalUploaded: number): void {
    if (totalUploaded !== this.expectedSize || this.uploadedBytes !== this.expectedSize) {
      throw new api.RsdError("EOF", tr("本地文件提前结束（期望 {0} B，实际 {1} B）", this.expectedSize, totalUploaded), { stage: "benchmark-file" })
    }
    this.uploadFinalized = true
  }

  verifyChunk(actual: Uint8Array): void {
    if (!this.uploadFinalized) {
      throw new api.RsdError("INVALID_ARGUMENT", tr("上行抽样尚未结束"), { stage: "benchmark-data" })
    }
    if (actual.length === 0) return
    const t0 = this.now()
    const chunkEnd = this.downloadedBytes + actual.length
    if (chunkEnd > this.expectedSize) {
      throw new api.RsdError("PROTOCOL", tr("下行数据超出原文件长度"), { stage: "benchmark-data" })
    }
    while (this.sampleIndex < this.samples.length && this.samples[this.sampleIndex].offset < chunkEnd) {
      const sample = this.samples[this.sampleIndex]
      const localOffset = sample.offset - this.downloadedBytes
      if (localOffset < 0 || actual[localOffset] !== sample.byte) {
        throw new api.RsdError("PROTOCOL", tr("下行校验不一致（偏移 {0}）", sample.offset), { stage: "benchmark-data" })
      }
      this.sampleIndex += 1
    }
    this.downloadedBytes = chunkEnd
    this.verifyMs += Math.max(0, this.now() - t0)
  }

  finish(totalDownloaded: number): void {
    if (totalDownloaded !== this.expectedSize || this.downloadedBytes !== this.expectedSize) {
      throw new api.RsdError("EOF", tr("回读长度异常：期望 {0} B，实际 {1} B", this.expectedSize, totalDownloaded), { stage: "benchmark-data" })
    }
    if (this.sampleIndex !== this.samples.length) {
      throw new api.RsdError("EOF", tr("下行抽样校验未覆盖所有样本"), { stage: "benchmark-data" })
    }
  }

  getVerifyMs(): number {
    return this.verifyMs
  }

  close(): void {
    this.samples.length = 0
  }
}

export function createBenchmarkVerifier(
  expectedSize: number,
  now: () => number = () => Date.now(),
): BenchmarkDataVerifier {
  return hasNativeSha256()
    ? new NativeSha256Verifier(expectedSize, now)
    : new SpotCheckVerifier(expectedSize, now)
}
