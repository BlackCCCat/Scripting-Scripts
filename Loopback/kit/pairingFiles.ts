// Offline file management only. Lockdownd records never participate in an RSD session.
import { encodeBplist } from "../core/bplist";
import { fromBase64, toBase64, utf8 } from "../core/bytes";
import { ed25519Sign } from "../core/crypto_utils";
import { PairingValidationError, validateLockdown } from "./lockdownValidation";
import { tx } from "../core/i18n";
import {
  hasClassicFields,
  hasRemoteFields,
  pairingDictionary,
  remoteRecord,
  savePairing,
  type PairingRecord,
} from "../core/pairing";
import type { PlistDict } from "./plist";

export type PairingMode = "rp" | "lockdown";
export type ImportChoice = PairingMode | "both";
type Summary = { name: string; model: string; unreadable?: boolean; checked?: boolean };
type Archive = Summary & { plist: string };
type PairingImport = { rp?: PairingRecord; lockdown?: Archive };
export class PairingSaveError extends Error {}
const archiveKey = "loopback.lockdown.v1";

function invalid() {
  return new PairingValidationError(tx("配对文件不完整或格式不正确。", "The pairing file is incomplete or invalid."));
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function archive(dict: PlistDict): Archive {
  // Store only Classic fields. Skipping the RP update must not leave a second
  // copy of that private key in the Lockdownd item.
  const fields: PlistDict = {};
  for (const key of ["HostID", "SystemBUID", "UDID"]) {
    const id = text(dict[key]);
    if (!id || /[\x00-\x1f\x7f]/.test(id)) throw invalid();
    fields[key] = id;
  }
  for (const key of [
    "HostCertificate",
    "DeviceCertificate",
    "HostPrivateKey",
    "RootCertificate",
    "RootPrivateKey",
    "EscrowBag",
  ]) {
    if (!(key in dict)) continue;
    const value = dict[key];
    if (!(value instanceof Uint8Array) || !value.length) throw invalid();
    fields[key] = value;
  }
  for (const key of ["DeviceName", "ProductType", "ProductVersion", "WiFiMACAddress"]) {
    if (!(key in dict)) continue;
    const value = dict[key];
    if (typeof value !== "string") throw invalid();
    fields[key] = value;
  }
  validateLockdown(fields);
  return {
    name: text(fields.DeviceName),
    model: text(fields.ProductType),
    checked: true,
    plist: toBase64(encodeBplist(fields)),
  };
}

async function validateRemote(rp: PairingRecord) {
  if (
    !rp.deviceUDID ||
    /[\x00-\x1f\x7f]/.test(rp.identifier + rp.deviceUDID) ||
    rp.publicKey.length !== 32 ||
    rp.altIrk.length !== 16
  ) {
    throw new PairingValidationError(
      tx(
        "请检查 RP 标识、设备 UDID、32 字节公钥和 16 字节设备 IRK。",
        "Check the RP identifier, device UDID, 32-byte public key and 16-byte device IRK.",
      ),
    );
  }
  let matched: boolean;
  try {
    const challenge = utf8("Loopback offline RP import");
    const signature = await ed25519Sign(rp.privateKey, challenge);
    const key = await crypto.subtle.importKey("raw", rp.publicKey, "Ed25519", false, ["verify"]);
    matched = await crypto.subtle.verify("Ed25519", key, signature, challenge);
  } catch {
    throw new PairingValidationError(
      tx(
        "RP 密钥验证失败，请检查密钥格式和 Ed25519 支持。",
        "Could not verify RP keys. Check the key format and Ed25519 support.",
      ),
    );
  }
  if (!matched)
    throw new PairingValidationError(tx("RP 公钥与私钥不匹配。", "The RP public and private keys do not match."));
}

// No writable credentials escape to the UI. Both halves must pass before a commit is available.
export async function inspectPairing(bytes: Uint8Array) {
  let rp: PairingRecord | undefined;
  try {
    // Buffer.slice can alias caller-owned memory. Validate a private snapshot instead.
    const dict = pairingDictionary(new Uint8Array(bytes));
    const classic = hasClassicFields(dict);
    if (!classic || hasRemoteFields(dict)) {
      rp = remoteRecord(dict);
      await validateRemote(rp);
    }
    const lockdown = classic ? archive(dict) : undefined;
    let disposed = false;
    return {
      rp: !!rp,
      lockdown: !!lockdown,
      save(choice: ImportChoice) {
        if (disposed) throw invalid();
        saveImport({ rp, lockdown }, choice);
      },
      dispose() {
        disposed = true;
        rp?.privateKey.fill(0);
      },
    };
  } catch (error) {
    rp?.privateKey.fill(0);
    if (error instanceof PairingValidationError) throw error;
    throw invalid();
  }
}

export function lockdownSummary(): Summary | null {
  const raw = Keychain.get(archiveKey);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (typeof value?.plist === "string" && value.plist)
      return { name: text(value.name), model: text(value.model), checked: value.checked === true };
  } catch {
    // Keep an unreadable archive removable without rendering its contents.
  }
  return { name: "", model: "", unreadable: true };
}

export interface LockdownCredentials {
  hostId: string;
  systemBuid: string;
  udid: string;
  hostCertificate: Uint8Array;
  hostPrivateKey: Uint8Array;
  deviceCertificate: Uint8Array;
}

/**
 * Load and validate the stored Lockdownd record for internal session use only.
 * Always validates offline (including legacy records) and never deletes on failure.
 */
export function loadLockdownCredentials(): { credentials: LockdownCredentials; dispose(): void } {
  const raw = Keychain.get(archiveKey);
  if (!raw) {
    throw new PairingValidationError(tx("尚未导入 Lockdownd 配对记录。", "No Lockdownd pairing record imported."));
  }
  let parsed: { plist?: unknown };
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new PairingValidationError(tx("Lockdownd 配对记录已损坏。", "The Lockdownd pairing record is corrupted."));
  }
  if (typeof parsed?.plist !== "string" || !parsed.plist) {
    throw new PairingValidationError(tx("Lockdownd 配对记录已损坏。", "The Lockdownd pairing record is corrupted."));
  }
  let dict: PlistDict;
  const plistBytes = fromBase64(parsed.plist);
  try {
    dict = pairingDictionary(plistBytes);
  } finally {
    plistBytes.fill(0);
  }
  const hostId = text(dict.HostID);
  const systemBuid = text(dict.SystemBUID);
  const udid = text(dict.UDID);
  const hostCertificate = dict.HostCertificate;
  const hostPrivateKey = dict.HostPrivateKey;
  const deviceCertificate = dict.DeviceCertificate;
  if (
    !hostId || !systemBuid || !udid ||
    /[\x00-\x1f\x7f]/.test(hostId + systemBuid + udid) ||
    !(hostCertificate instanceof Uint8Array) || !hostCertificate.length ||
    !(hostPrivateKey instanceof Uint8Array) || !hostPrivateKey.length ||
    !(deviceCertificate instanceof Uint8Array) || !deviceCertificate.length
  ) {
    if (hostPrivateKey instanceof Uint8Array) hostPrivateKey.fill(0);
    throw invalid();
  }
  try {
    validateLockdown(dict);
  } catch (error) {
    hostPrivateKey.fill(0);
    throw error;
  }
  const credentials: LockdownCredentials = {
    hostId,
    systemBuid,
    udid,
    hostCertificate: new Uint8Array(hostCertificate),
    hostPrivateKey: new Uint8Array(hostPrivateKey),
    deviceCertificate: new Uint8Array(deviceCertificate),
  };
  hostPrivateKey.fill(0);
  return {
    credentials,
    dispose() {
      credentials.hostPrivateKey.fill(0);
      credentials.hostCertificate.fill(0);
      credentials.deviceCertificate.fill(0);
    },
  };
}

export function removeLockdown() {
  if (!Keychain.remove(archiveKey)) throw new Error(tx("钥匙串移除失败。", "Could not remove the Keychain item."));
}

function saveImport(input: PairingImport, choice: ImportChoice) {
  const rp = choice === "lockdown" ? undefined : input.rp;
  const classic = choice === "rp" ? undefined : input.lockdown;
  if ((choice !== "lockdown" && !rp) || (choice !== "rp" && !classic)) throw invalid();
  if (!classic) {
    if (rp) savePairing(rp);
    return;
  }
  const previous = Keychain.get(archiveKey);
  if (!Keychain.set(archiveKey, JSON.stringify(classic))) {
    throw new PairingSaveError(tx("无法保存 Lockdownd 记录。", "Could not save the Lockdownd record."));
  }
  if (!rp) return;
  try {
    savePairing(rp);
  } catch (error) {
    const restored = previous === null ? Keychain.remove(archiveKey) : Keychain.set(archiveKey, previous);
    if (!restored)
      throw new PairingSaveError(
        tx(
          "RP 保存失败，Lockdownd 记录未能回滚，请检查两份记录。",
          "RP save and Lockdownd rollback failed. Check both records.",
        ),
      );
    throw error;
  }
}
