// 配对记录：解析、钥匙串存取。
//
// 记录可以是本脚本自己配出来的，也可以是别的工具导出的配对文件
// .mobiledevicepairing（plist，字段 identifier / private_key / public_key / alt_irk）。
// 也可以由脚本自己配对（见 pair_setup.ts）：广播一个可配对主机，用 PIN 走 SRP。

import { ED25519_PKCS8_PREFIX } from "./crypto_utils";
import { tx } from "./i18n";
import { fromBase64, fromHex, toHex, toBase64 } from "./bytes";
import { encodeBplist, isBplist, type PlistValue } from "./bplist";
import { decodePlist, isPlistDict, type PlistDict } from "../kit/plist";

export interface PairingRecord {
  /** 主机标识，pair-verify 的签名里要原样带上。 */
  identifier: string;
  /** Ed25519 私钥种子，32 字节。 */
  privateKey: Uint8Array;
  /** Ed25519 公钥，32 字节；导入时用于验签。 */
  publicKey: Uint8Array;
  /** 设备身份解析密钥，用来校验 Bonjour 服务公告里的 authTag 是不是这台设备。 */
  altIrk: Uint8Array;
  /** 本机对外广播用的 IRK。和上面那个是两码事：一个认设备，一个认自己。 */
  hostAltIrk?: Uint8Array;
  deviceName: string;
  deviceUDID: string;
}

interface StoredRecord {
  identifier: string;
  privateKey: string;
  publicKey: string;
  altIrk: string;
  hostAltIrk?: string;
  deviceName: string;
  deviceUDID: string;
}

/*
  Keychain 的键名，**不要改**。

  名字带 wloc 只是历史原因（这套协议层最早写在那个脚本里）。改成别的名字，
  用户钥匙串里已经存好的配对记录就读不到了，等于强制所有人重新配对一次。
  Keychain 本来就按脚本隔离，键名叫什么都不会和别人串台，没有改的必要。
*/
const KEYCHAIN_KEY = "wloc_pairing_record_v3";
/** 更早一版的记录（hex 字段、键名不同），读到后自动迁移。 */
const LEGACY_KEYCHAIN_KEY = "wloc_pairing_record_v2";

/**
 * 取配对记录：仅从本脚本 Keychain 读取。
 */
export function loadPairing(): PairingRecord | null {
  const current = readFrom(KEYCHAIN_KEY);
  if (current) return current;

  const legacy = readLegacy();
  if (legacy) {
    // 迁移失败就把私钥清零再抛——半截状态下留着明文私钥没有意义。
    try {
      savePairing(legacy);
      return legacy;
    } catch (error) {
      legacy.privateKey.fill(0);
      throw error;
    }
  }

  return null;
}

/** 存：配对记录只进入 Loopback 自己的 Keychain。 */
export function savePairing(record: PairingRecord): void {
  const stored = encodeStored(record);
  // 返回值必须看：写钥匙串会失败（锁屏、权限变更），静默忽略的话用户以为配好了，
  // 下次启动才发现记录不在。
  if (!Keychain.set(KEYCHAIN_KEY, JSON.stringify(stored))) {
    throw new Error("无法保存配对记录，请检查钥匙串访问后重试");
  }
  // 配对记录只保存在 Loopback 自己的 Keychain。
}


/** 只移除当前和旧版 RP 记录，Lockdownd 独立保存。 */
export function deletePairing(): void {
  Keychain.remove(KEYCHAIN_KEY);
  Keychain.remove(LEGACY_KEYCHAIN_KEY);
  // 配对记录不再有 shared Storage 副本。
}

function encodeStored(record: PairingRecord): StoredRecord {
  return {
    identifier: record.identifier,
    privateKey: toHex(record.privateKey),
    publicKey: toHex(record.publicKey),
    altIrk: toHex(record.altIrk),
    hostAltIrk: record.hostAltIrk ? toHex(record.hostAltIrk) : undefined,
    deviceName: record.deviceName,
    deviceUDID: record.deviceUDID,
  };
}

/** 存成的那份 JSON 还原成记录。缺关键字段的当没有。 */
export function decodeStored(stored: StoredRecord | null | undefined): PairingRecord | null {
  if (!stored || typeof stored !== "object") return null;
  if (!stored.identifier || !stored.privateKey) return null;
  try {
    return {
      identifier: stored.identifier,
      privateKey: fromHex(stored.privateKey),
      publicKey: fromHex(stored.publicKey ?? ""),
      altIrk: fromHex(stored.altIrk ?? ""),
      hostAltIrk: stored.hostAltIrk ? fromHex(stored.hostAltIrk) : undefined,
      deviceName: stored.deviceName ?? "",
      deviceUDID: stored.deviceUDID ?? "",
    };
  } catch {
    return null;
  }
}

function readFrom(key: string): PairingRecord | null {
  try {
    const raw = Keychain.get(key);
    return raw ? decodeStored(JSON.parse(raw) as StoredRecord) : null;
  } catch {
    return null;
  }
}

function readLegacy(): PairingRecord | null {
  try {
    const raw = Keychain.get(LEGACY_KEYCHAIN_KEY);
    if (!raw) return null;
    const legacy = JSON.parse(raw) as Record<string, string>;
    if (!legacy.identifier || !legacy.hostPrivateSeed) return null;
    return {
      identifier: legacy.identifier,
      privateKey: fromHex(legacy.hostPrivateSeed),
      publicKey: fromHex(legacy.hostPublicKey ?? ""),
      altIrk: new Uint8Array(0),
      deviceName: legacy.deviceName ?? "",
      deviceUDID: legacy.deviceUDID ?? "",
    };
  } catch {
    return null;
  }
}

// ── 解析导入的文件 ──────────────────────────────────────────────────────────

// Accept a raw seed, a libsodium seed + public key, or the exact RFC 8410 PKCS#8 encoding.
function seed32(bytes: Uint8Array, publicKey: Uint8Array): Uint8Array {
  if (bytes.length === 32) return bytes;
  if (bytes.length === 64 && publicKey.length === 32 && publicKey.every((b, i) => b === bytes[i + 32]))
    return bytes.subarray(0, 32);
  if (bytes.length === 48 && ED25519_PKCS8_PREFIX.every((b, i) => b === bytes[i])) return bytes.subarray(16);
  throw new Error(tx("RP 私钥格式无效。", "Invalid RP private key format."));
}

function asBytes(value: PlistValue | undefined): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value) && value.length <= 64 &&
      value.every(b => typeof b === "number" && Number.isInteger(b) && b >= 0 && b <= 255))
    return new Uint8Array(value as number[]);
  if (typeof value !== "string") return null;
  const text = value.trim().replace(/^<([0-9a-fA-F]+)>$/, "$1");
  if (!text || text.length > 128) return null;
  if (/^(?:[0-9a-fA-F]{2})+$/.test(text)) return fromHex(text);
  const bytes = fromBase64(text);
  const encoded = toBase64(bytes);
  return text === encoded || text === encoded.replace(/=+$/, "") ? bytes : null;
}

function asString(value: PlistValue | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function pick(dict: Record<string, PlistValue>, keys: string[]): PlistValue | undefined {
  for (const key of keys) {
    if (dict[key] !== undefined) return dict[key];
  }
  return undefined;
}

const IDENTIFIER_KEYS = ["identifier", "HostID", "hostId", "host_id"];
const RP_PRIVATE_KEYS = ["private_key", "hostPrivateSeed", "privateKey"];
const PUBLIC_KEYS = ["public_key", "hostPublicKey", "HostPublicKey", "publicKey"];
const ALT_IRK_KEYS = ["alt_irk", "altIrk", "AltIRK"];
const HOST_ALT_IRK_KEYS = ["host_alt_irk", "hostAltIrk", "HostAltIRK"];
const NAME_KEYS = ["device_name", "deviceName", "DeviceName", "name"];
const UDID_KEYS = ["device_udid", "deviceUDID", "DeviceUDID", "UDID", "udid"];

export function hasRemoteFields(dict: PlistDict) {
  return ["identifier", ...RP_PRIVATE_KEYS, ...PUBLIC_KEYS, ...ALT_IRK_KEYS, ...HOST_ALT_IRK_KEYS].some(key => key in dict);
}

export function hasClassicFields(dict: PlistDict) {
  return ["SystemBUID", "HostCertificate", "DeviceCertificate", "RootCertificate", "RootPrivateKey", "EscrowBag"].some(key => key in dict);
}

export function remoteRecord(dict: PlistDict): PairingRecord {
  // Classic HostID/HostPrivateKey also occur in old RP exports. Never use a
  // Classic certificate key as an Ed25519 seed when either record is incomplete.
  const classic = hasClassicFields(dict);
  const ids = UDID_KEYS.filter(key => key in dict).map(key => asString(dict[key]).toLowerCase());
  if (new Set(ids).size > 1) throw new Error(tx("设备标识不一致。", "Device identifiers do not match."));
  const identifier = asString(pick(dict, classic ? ["identifier"] : IDENTIFIER_KEYS));
  if (!identifier) {
    throw new Error(tx("缺少 RP 标识。", "Missing RP identifier."));
  }

  const privateKey = asBytes(pick(dict, classic ? RP_PRIVATE_KEYS : [...RP_PRIVATE_KEYS, "HostPrivateKey"]));
  const publicKey = asBytes(pick(dict, PUBLIC_KEYS)) ?? new Uint8Array(0);
  const altIrk = asBytes(pick(dict, ALT_IRK_KEYS)) ?? new Uint8Array(0);
  const host = pick(dict, HOST_ALT_IRK_KEYS);
  const hostAltIrk = asBytes(host);
  if (!privateKey || (host !== undefined && hostAltIrk?.length !== 16))
    throw new Error(tx("RP 密钥格式无效。", "Invalid RP key data."));

  return {
    identifier,
    privateKey: seed32(privateKey, publicKey),
    publicKey,
    altIrk,
    hostAltIrk: hostAltIrk ?? undefined,
    deviceName: asString(pick(dict, NAME_KEYS)),
    deviceUDID: asString(pick(dict, UDID_KEYS)),
  };
}

export const maxPairingBytes = 2 * 1024 * 1024;

export function pairingDictionary(bytes: Uint8Array): PlistDict {
  if (!bytes.length || bytes.length > maxPairingBytes) throw new Error(tx("文件为空或超过 2 MB。", "Empty file or larger than 2 MB."));
  try {
    const text = isBplist(bytes) ? "" : new TextDecoder().decode(bytes).trimStart();
    // Buffer's relaxed Base64 decoder silently drops unrelated characters.
    if (text.startsWith("<")) {
      for (const match of text.matchAll(/<data\s*>([^<]*)<\/data>/g)) {
        const data = match[1].replace(/\s/g, "");
        if (toBase64(fromBase64(data)) !== data) throw new Error();
      }
    }
    const root = text.startsWith("{") ? JSON.parse(text) : decodePlist(bytes);
    if (isPlistDict(root)) return root;
  } catch {
    // Parser errors can contain the original file contents.
  }
  throw new Error(tx("无法识别配对文件。", "Unrecognized pairing file."));
}

export function parsePairingFile(bytes: Uint8Array): PairingRecord {
  return remoteRecord(pairingDictionary(bytes));
}

// ── 导出 ───────────────────────────────────────────────────────────
//
// 三种格式都能被本脚本的 `parsePairingFile` 读回来；XML plist 和二进制 plist
// 字段名是跨工具通用的那一套，刻意保持不变，这样导出的文件别的工具也读得回去。
// 既给文件，也给一份纯文本，后者配合「从剪贴板粘贴」迁移更省事。

/** 配对记录可导出的格式。 */
export type PairingExportFormat = "xml" | "binary" | "json";

export const PAIRING_EXPORT_FORMATS: {
  id: PairingExportFormat;
  label: string;
  detail: string;
  /** 建议的文件扩展名 */
  extension: string;
  /** 是不是纯文本——纯文本才能直接往剪贴板放 */
  text: boolean;
}[] = [
  {
    id: "xml",
    label: "XML plist",
    get detail() { return tx("纯文本，便于在工具之间迁移。", "Plain text for transfers between tools."); },
    extension: "mobiledevicepairing",
    text: true,
  },
  {
    id: "binary",
    get label() { return tx("二进制 plist", "Binary plist"); },
    get detail() { return tx("体积小，和设备自己生成的格式一致。", "Compact, in the device’s own format."); },
    extension: "mobiledevicepairing",
    text: false,
  },
  {
    id: "json",
    label: "JSON",
    get detail() { return tx("十六进制字段，便于人工核对。", "Hexadecimal fields for manual inspection."); },
    extension: "json",
    text: true,
  },
];

/** plist 的 data 字段要 base64。 */
function base64Of(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * XML plist。
 *
 * 字段名照 `.mobiledevicepairing` 那套，所以和别的工具可以互导。
 * `alt_irk` 为空时不写——有些记录本来就没有这一项，写个空 data 反而容易被误读。
 */
export function exportPairingAsXml(record: PairingRecord): string {
  const entries: string[] = [
    `  <key>identifier</key>\n  <string>${xmlEscape(record.identifier)}</string>`,
    `  <key>private_key</key>\n  <data>${base64Of(record.privateKey)}</data>`,
  ];
  if (record.publicKey.length > 0) {
    entries.push(`  <key>public_key</key>\n  <data>${base64Of(record.publicKey)}</data>`);
  }
  if (record.altIrk.length > 0) {
    entries.push(`  <key>alt_irk</key>\n  <data>${base64Of(record.altIrk)}</data>`);
  }
  if (record.hostAltIrk && record.hostAltIrk.length > 0) {
    entries.push(`  <key>host_alt_irk</key>\n  <data>${base64Of(record.hostAltIrk)}</data>`);
  }
  if (record.deviceName) {
    entries.push(`  <key>device_name</key>\n  <string>${xmlEscape(record.deviceName)}</string>`);
  }
  if (record.deviceUDID) {
    entries.push(`  <key>device_udid</key>\n  <string>${xmlEscape(record.deviceUDID)}</string>`);
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    entries.join("\n"),
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

/** 二进制 plist，和设备自己生成的格式一致。 */
export function exportPairingAsBinary(record: PairingRecord): Uint8Array {
  const dict: Record<string, PlistValue> = {
    identifier: record.identifier,
    private_key: record.privateKey,
  };
  if (record.publicKey.length > 0) dict.public_key = record.publicKey;
  if (record.altIrk.length > 0) dict.alt_irk = record.altIrk;
  if (record.hostAltIrk && record.hostAltIrk.length > 0) dict.host_alt_irk = record.hostAltIrk;
  if (record.deviceName) dict.device_name = record.deviceName;
  if (record.deviceUDID) dict.device_udid = record.deviceUDID;
  return encodeBplist(dict);
}

/** JSON，十六进制字段，便于人工核对。 */
export function exportPairingAsJson(record: PairingRecord): string {
  return JSON.stringify(
    {
      identifier: record.identifier,
      privateKey: toHex(record.privateKey),
      publicKey: toHex(record.publicKey),
      altIrk: toHex(record.altIrk),
      ...(record.hostAltIrk ? { hostAltIrk: toHex(record.hostAltIrk) } : {}),
      deviceName: record.deviceName,
      deviceUDID: record.deviceUDID,
    },
    null,
    2,
  );
}
