// The imported root can prove that the file is internally consistent, never device trust.
import { fromBase64, fromUtf8, toBase64, toHex } from "../core/bytes";
import { tx } from "../core/i18n";
import type { PlistDict } from "./plist";

type Key = {
  isPrivate: boolean;
  type: string;
  n: { bitLength(): number; equals(value: Key["n"]): boolean };
  e: number;
  curveName: string;
  pubKeyHex: string;
  generatePublicKeyHex(): string;
};
type Certificate = {
  readCertPEM(pem: string): void;
  getPublicKey(): Key;
  getPublicKeyHex(): string;
  getNotBefore(): string;
  getNotAfter(): string;
  getIssuerHex(): string;
  getSubjectHex(): string;
  getSignatureAlgorithmField(): string;
  getSignatureAlgorithmName(): string;
  getSignatureValueHex(): string;
  verifySignature(key: Key): boolean;
};
type Library = {
  X509: new () => Certificate;
  ASN1HEX: { isASN1HEX(hex: string): boolean };
  KEYUTIL: { getKey(pem: string): Key };
  Signature: new (params: { alg: string }) => {
    init(key: Key): void;
    updateString(text: string): void;
    sign(): string;
    verify(signature: string): boolean;
  };
  zulutodate(time: string): Date;
};

export class PairingValidationError extends Error {}

function check(condition: unknown, zh: string, en: string): asserts condition {
  if (!condition) throw new PairingValidationError(tx(zh, en));
}

function pem(lib: Library, value: unknown, privateKey = false) {
  if (!(value instanceof Uint8Array) || value.length > 32768) throw new Error();
  const text = fromUtf8(value).replace(/\0+$/, "").trim();
  const match = /^-----BEGIN ([A-Z ]+)-----\s+([A-Za-z0-9+/=\s]+)-----END \1-----$/.exec(text);
  if (!match || !(privateKey ? /^(RSA |EC )?PRIVATE KEY$/.test(match[1]) : match[1] === "CERTIFICATE"))
    throw new Error();
  const b64 = match[2].replace(/\s/g, "");
  const der = fromBase64(b64);
  try {
    if (der[0] !== 0x30 || toBase64(der) !== b64) throw new Error();
    if (!lib.ASN1HEX.isASN1HEX(toHex(der))) throw new Error();
    return "-----BEGIN " + match[1] + "-----\n" + b64 + "\n-----END " + match[1] + "-----";
  } finally {
    der.fill(0);
  }
}

function checkKey(key: Key) {
  if (key.type === "RSA" && key.n.bitLength() <= 8192 && key.e > 1) return;
  if (key.type === "EC" && key.curveName) return;
  throw new Error();
}

function readCertificate(lib: Library, value: unknown) {
  const cert = new lib.X509();
  cert.readCertPEM(pem(lib, value));
  const key = cert.getPublicKey();
  checkKey(key);
  if (!cert.getSignatureValueHex() || cert.getSignatureAlgorithmField() !== cert.getSignatureAlgorithmName())
    throw new Error();
  const now = Date.now();
  check(
    lib.zulutodate(cert.getNotBefore()).getTime() <= now && now <= lib.zulutodate(cert.getNotAfter()).getTime(),
    "Lockdownd 证书已过期或尚未生效，请核对系统时间。",
    "A Lockdownd certificate has expired or is not yet valid. Check the system clock.",
  );
  return { cert, key };
}

function privateKey(lib: Library, value: unknown, expected: Key) {
  const key = lib.KEYUTIL.getKey(pem(lib, value, true));
  checkKey(key);
  if (!key.isPrivate || key.type !== expected.type) return false;
  if (key.type === "EC") {
    return key.curveName === expected.curveName && key.generatePublicKeyHex() === expected.pubKeyHex;
  }
  if (!key.n.equals(expected.n) || key.e !== expected.e) return false;
  // Also exercise the private key, since a damaged key may still have the correct public fields.
  const challenge = "Loopback offline pairing validation";
  const signer = new lib.Signature({ alg: "SHA256withRSA" });
  const verifier = new lib.Signature({ alg: "SHA256withRSA" });
  signer.init(key);
  signer.updateString(challenge);
  verifier.init(expected);
  verifier.updateString(challenge);
  return verifier.verify(signer.sign());
}

export function validateLockdown(fields: PlistDict) {
  try {
    // Load locally only for Classic imports, including composite files. No install or network access.
    let lib: Library;
    try {
      lib = require("./vendor/jsrsasign.js") as Library;
      if (!lib.X509 || !lib.KEYUTIL) throw new Error();
    } catch {
      throw new PairingValidationError(
        tx(
          "证书验证组件不可用，请重新同步完整脚本。",
          "Certificate checker unavailable. Sync the complete script again.",
        ),
      );
    }
    const host = readCertificate(lib, fields.HostCertificate);
    const device = readCertificate(lib, fields.DeviceCertificate);
    check(
      host.cert.getPublicKeyHex() !== device.cert.getPublicKeyHex(),
      "主机和设备证书使用了同一把公钥。",
      "The host and device certificates use the same public key.",
    );
    check(
      privateKey(lib, fields.HostPrivateKey, host.key),
      "Lockdownd 主机证书与私钥不匹配。",
      "The Lockdownd host certificate and private key do not match.",
    );
    check(
      !fields.RootPrivateKey || fields.RootCertificate,
      "缺少与根私钥对应的根证书。",
      "The root private key requires a root certificate.",
    );
    if (fields.RootCertificate) {
      const root = readCertificate(lib, fields.RootCertificate);
      if (fields.RootPrivateKey) {
        check(
          privateKey(lib, fields.RootPrivateKey, root.key),
          "Lockdownd 根证书与私钥不匹配。",
          "The Lockdownd root certificate and private key do not match.",
        );
      }
      for (const { cert } of [root, host, device]) {
        check(
          cert.getIssuerHex() === root.cert.getSubjectHex() && cert.verifySignature(root.key),
          "Lockdownd 证书链签名验证失败。",
          "Lockdownd certificate chain verification failed.",
        );
      }
    }
  } catch (error) {
    if (error instanceof PairingValidationError) throw error;
    // The parser may include key material in exceptions. Never forward it.
    throw new PairingValidationError(
      tx(
        "无法验证 Lockdownd 证书或私钥，请检查文件。",
        "Could not validate the Lockdownd certificates or private key. Check the file.",
      ),
    );
  }
}
