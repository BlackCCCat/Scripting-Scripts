type NativeObject = { send<T>(selector: string, ...args: unknown[]): T }
type Lookup = (name: string) => NativeObject & {
  alloc(): {
    initWithURL(url: unknown): NativeObject | null
    initRequiringSecureCoding(required: boolean): NativeObject
  }
}

let lookup: Lookup | null | undefined

// NSData may already be JS bytes rather than an Objective-C proxy.
function readArchive(value: unknown): string | null | undefined {
  if (ArrayBuffer.isView(value)) {
    const bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    return Data.fromUint8Array(bytes)?.toRawString()
  }
  if (value instanceof ArrayBuffer) return Data.fromArrayBuffer(value)?.toRawString()
  if (Array.isArray(value)) return Data.fromUint8Array(new Uint8Array(value))?.toRawString()
  if (typeof value === "string") {
    return value.trimStart().startsWith("<") ? value : Data.fromBase64String(value)?.toRawString()
  }
  if (value && typeof value === "object") {
    const data = value as Partial<Data & NativeObject>
    if (typeof data.toRawString === "function") return data.toRawString()
    if (typeof data.send === "function") {
      return Data.fromBase64String(data.send<string>("base64EncodedStringWithOptions:", 0))?.toRawString()
    }
  }
  return null
}

// Archive only the small native UIImage. The bridge cannot pass a renderer drawing block.
function thumbnailPNG(raw: NativeObject, getClass: Lookup): Data | null {
  const archive = getClass("NSKeyedArchiver").alloc().initRequiringSecureCoding(true)
  archive.send("setOutputFormat:", 100) // NSPropertyListXMLFormat_v1_0
  archive.send("encodeObject:forKey:", raw, "image")
  const xml = readArchive(archive.send("encodedData"))
  if (!xml) return null
  for (const match of xml.matchAll(/<data>([^<]+)<\/data>/g)) {
    const base64 = match[1].replace(/\s/g, "")
    // PDFKit usually archives PNG bytes. Avoid decoding and re-encoding every page.
    if (base64.startsWith("iVBORw0KGgo")) return Data.fromBase64String(base64)
    const png = UIImage.fromBase64String(base64)?.toPNGData()
    if (png) return png
  }
  return null
}

export type ThumbnailReader = (pageIndex: number) => Data | null

export function openThumbnailReader(path: string): ThumbnailReader | null {
  if (lookup === undefined) {
    try {
      lookup = require("UIKit").getClass ?? null
    } catch {
      lookup = null
    }
  }
  const getClass = lookup
  if (!getClass) return null
  const url = getClass("NSURL").send("fileURLWithPath:", path)
  const document = getClass("PDFDocument").alloc().initWithURL(url)
  if (!document || document.send<boolean>("isLocked")) return null

  return (pageIndex) => {
    const page = document.send<NativeObject | null>("pageAtIndex:", pageIndex)
    if (!page) return null
    const raw = page.send<NativeObject | UIImage | null>(
      "thumbnailOfSize:forBox:", { width: 96, height: 128 }, 1
    )
    if (!raw) return null
    return raw instanceof UIImage ? raw.toPNGData() : thumbnailPNG(raw, getClass)
  }
}
