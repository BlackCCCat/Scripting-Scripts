import { tr, isEnglish } from "../../core/i18n";
import { api } from "../runtime"
import type { PlistValue, PlistDict } from "rsd-sdk"

export function asDict(value: PlistValue | undefined): PlistDict | null {
  if (!value || typeof value !== "object") return null
  if (Array.isArray(value) || value instanceof Uint8Array || value instanceof Date) return null
  if (value instanceof api.PlistUid || value instanceof api.PlistReal) return null
  return value as PlistDict
}

export function asString(value: PlistValue | undefined): string | null {
  return typeof value === "string" ? value : null
}

export function formatValue(value: PlistValue | undefined): string {
  if (value === null || value === undefined) return "—"
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "bigint") return String(value)
  if (typeof value === "boolean") return value ? tr("是") : tr("否")
  if (value instanceof Date) return value.toLocaleString((isEnglish() ? "en-US" : "zh-CN"))
  if (value instanceof Uint8Array) return formatBytesValue(value)
  if (value instanceof api.PlistUid) return `UID(${value.value})`
  if (value instanceof api.PlistReal) return String(value.value)
  try {
    return JSON.stringify(value, (_key, item) => (typeof item === "bigint" ? item.toString() : item))
  } catch {
    return String(value)
  }
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1e12) return `${(bytes / 1e12).toFixed(2)} TB`
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} KB`
  return `${bytes} B`
}

function formatBytesValue(bytes: Uint8Array): string {
  const text = printableText(bytes)
  if (text !== null) return text
  const hex = Array.from(bytes.subarray(0, 16), byte => byte.toString(16).padStart(2, "0")).join("")
  return bytes.length > 16 ? tr("{0}…（{1} 字节）", hex, bytes.length) : hex
}

function printableText(bytes: Uint8Array): string | null {
  let end = bytes.length
  while (end > 0 && bytes[end - 1] === 0) end -= 1
  if (end === 0) return null

  const parts: string[] = []
  let current = ""
  for (let index = 0; index < end; index += 1) {
    const byte = bytes[index]
    if (byte === 0) {
      if (current) parts.push(current)
      current = ""
      continue
    }
    const isPrintable = (byte >= 0x20 && byte <= 0x7e) || byte === 0x09 || byte === 0x0a
    if (!isPrintable) return null
    current += String.fromCharCode(byte)
  }
  if (current) parts.push(current)
  return parts.length > 0 ? parts.join(" ") : null
}
