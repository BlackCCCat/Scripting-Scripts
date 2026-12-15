import { publishLocal, type LocalPublisher } from "./pairingPublisher";
import { tx } from "./i18n";
import { createServer, type Socket } from "node:net";
import { concat, utf8, toBase64, fromBase64 } from "./bytes";
import { hkdfSha512, chachaOpen, chachaSeal, ed25519Sign } from "./crypto_utils";
import { createSRP, equalBytes } from "./srp";
import { encode, decode, type OpackValue } from "./opack";
import { pairingTXT } from "./bonjour";
import { RpPairingSocket } from "./rppairing";
import { wrapSocket } from "./tcp";
import { withTimeout } from "./stream";
import { debugLog, describeError } from "./debug";
import { decodeTLV8, encodeTLV8, TLV8Type as T, hasError, type TLV8Entry } from "./tlv8";
import type { PairingRecord } from "./pairing";

export interface PairingHostIdentity { identifier: string; privateKey: Uint8Array; publicKey: Uint8Array; hostAltIRK: Uint8Array }
export async function createHostIdentity(): Promise<PairingHostIdentity> {
  const pair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const privateDER = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey) as ArrayBuffer);
  const publicKey = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  if (privateDER.length !== 48 || publicKey.length !== 32) throw new Error("无法生成配对身份");
  const privateKey = privateDER.slice(16); privateDER.fill(0);
  return {identifier: crypto.randomUUID().toUpperCase(), privateKey, publicKey,
    hostAltIRK: crypto.getRandomValues(new Uint8Array(16))};
}
export function createPIN(): string {
  // Rejection sampling avoids modulo bias.
  const sample = new Uint32Array(1);
  do { crypto.getRandomValues(sample); } while (sample[0] >= 4_294_000_000);
  const pin = String(sample[0] % 1_000_000).padStart(6, "0"); sample.fill(0); return pin;
}
function nonce(step: number) { return concat(new Uint8Array(4), utf8(`PS-Msg0${step}`)); }

/** Device is the rppairing host/initiator; this script answers as the accessory. */
async function acceptPairing(socket: RpPairingSocket, host: PairingHostIdentity, pin: string, displayName: string, onStatus: (message: string) => void): Promise<PairingRecord> {
  let sessionKey: Uint8Array | undefined, cipher: Uint8Array | undefined, plain: Uint8Array | undefined;
  async function send(entries: TLV8Entry[]) {
    await socket.sendPlain({event: {_0: {pairingData: {_0: {data: toBase64(encodeTLV8(entries)), startNewSession: false, kind: "setupManualPairing"}}}}});
  }
  async function receive(state: number) {
    const value = await socket.receive();
    const encoded = value?.event?._0?.pairingData?._0?.data;
    if (typeof encoded !== "string" || encoded.length > 65535) throw new Error("无效的配对消息");
    const tlv = decodeTLV8(fromBase64(encoded));
    const states = tlv.get(T.State);
    if (hasError(tlv) || states?.length !== 1 || states[0] !== state) throw new Error("配对状态不匹配");
    return tlv;
  }
  try {
    debugLog("pairsetup", "Waiting for handshake");
    const request = await socket.receive();
    const handshake = request?.request?._0?.handshake?._0;
    if (!handshake || handshake.hostOptions?.attemptPairVerify === true) throw new Error("仅支持设备发起的首次配对");
    await socket.sendPlain({response: {forRequestIdentifier: 0, _1: {handshake: {_0: {
      wireProtocolVersion: 26, minimumSupportedWireProtocolVersion: 8,
      deviceOptions: {allowsPairSetup: true, allowsPinlessPairing: false, allowsIncomingTunnelConnections: false,
        allowsUpgradeOfLockdownPairings: false, allowsSharingSensitiveInfo: false},
      peerDeviceInfo: {udid: "", deviceKVSIncludesSensitiveInfo: false, identifier: "", name: displayName, model: "Mac17,7"},
    }}}}});
    debugLog("pairsetup", "Handshake replied, waiting for M1");
    await receive(1);
    debugLog("pairsetup", "M1 received");
    const challenge = await createSRP(pin);
    await send([{type:T.State, data:new Uint8Array([2])}, {type:T.Salt, data:challenge.salt}, {type:T.PublicKey, data:challenge.publicKey}]);
    debugLog("pairsetup", "M2 sent, waiting for M3");
    onStatus(tx("请在系统设置中输入配对 PIN", "Enter the pairing PIN in Settings."));
    const m3 = await receive(3);
    debugLog("pairsetup", "M3 received");
    const A = m3.get(T.PublicKey), proof = m3.get(T.Proof);
    if (!A || proof?.length !== 64) throw new Error("无效的 SRP 证明");
    const reply = await challenge.prove(A);
    sessionKey = reply.key;
    if (!equalBytes(proof, reply.clientProof)) {
      await send([{type:T.State, data:new Uint8Array([4])}, {type:T.ErrorResponse, data:new Uint8Array([2])}]);
      throw new Error(tx("配对 PIN 不匹配，请重试", "Incorrect pairing PIN. Try again."));
    }
    await send([{type:T.State, data:new Uint8Array([4])}, {type:T.Proof, data:reply.serverProof}]);
    cipher = await hkdfSha512(sessionKey, utf8("Pair-Setup-Encrypt-Salt"), utf8("Pair-Setup-Encrypt-Info"));
    debugLog("pairsetup", "M4 sent, waiting for M5");
    const m5 = await receive(5), encrypted = m5.get(T.EncryptedData);
    if (!encrypted || encrypted.length < 16) throw new Error("缺少设备身份");
    plain = await chachaOpen(cipher, nonce(5), encrypted);
    debugLog("pairsetup", "M5 received");
    const identity = decodeTLV8(plain), infoBytes = identity.get(T.Info);
    if (!infoBytes) throw new Error("缺少设备身份信息");
    const info = decode(infoBytes) as {[key: string]: OpackValue};
    if (!info || typeof info !== "object" || Array.isArray(info) || info instanceof Uint8Array ||
      !(info.altIRK instanceof Uint8Array) || info.altIRK.length !== 16) throw new Error("设备身份信息无效");
    for (const field of ["accountID", "model", "name", "remotepairing_udid"]) {
      const value = info[field];
      if (typeof value !== "string" || utf8(value).length > 1024 || value.includes("\0")) throw new Error("设备身份字段无效");
    }
    const deviceIRK = info.altIRK.slice();
    const accessoryX = await hkdfSha512(sessionKey, utf8("Pair-Setup-Accessory-Sign-Salt"), utf8("Pair-Setup-Accessory-Sign-Info"));
    let signature: Uint8Array;
    try { signature = await ed25519Sign(host.privateKey, concat(accessoryX, utf8(host.identifier), host.publicKey)); }
    finally { accessoryX.fill(0); }
    const m6 = encodeTLV8([{type:T.Identifier, data:utf8(host.identifier)}, {type:T.PublicKey, data:host.publicKey},
      {type:T.Signature, data:signature}, {type:T.Info, data:encode({
        altIRK:host.hostAltIRK, btAddr:"11:22:33:44:55:66", mac:new Uint8Array([17,34,51,68,85,102]),
        remotepairing_serial_number:"AAAAAAAAAAAA", accountID:host.identifier, remotepairing_udid:"", model:"Mac17,7", name:displayName,
      })}]);
    try { await send([{type:T.EncryptedData, data:await chachaSeal(cipher, nonce(6), m6)}, {type:T.State, data:new Uint8Array([6])}]); }
    finally { m6.fill(0); }
    return {identifier:host.identifier, privateKey:host.privateKey.slice(), publicKey:host.publicKey.slice(), altIrk:deviceIRK, hostAltIrk:host.hostAltIRK.slice(),
      deviceName:typeof info.name === "string" ? info.name : "", deviceUDID:typeof info.remotepairing_udid === "string" ? info.remotepairing_udid : ""};
  } finally { sessionKey?.fill(0); cipher?.fill(0); plain?.fill(0); }
}

interface PairingOptions {
  runLocal: LocalPublisher;
  signal: AbortSignal;
  onReady: (expiresAt: number) => void;
  onStatus: (message: string) => void;
}
export async function pairThisDevice(host: PairingHostIdentity, pin: string, {runLocal, signal, onReady, onStatus}: PairingOptions): Promise<PairingRecord> {
  if (!/^\d{6}$/.test(pin)) throw new Error("配对 PIN 无效");
  // Keep a single advertised name throughout this handshake.
  const txtRecord = pairingTXT(host.identifier, host.hostAltIRK);
  let activeSocket: Socket | undefined;
  let publication: Awaited<ReturnType<typeof publishLocal>> | undefined;
  let attempts = 0, ended = false;
  let done!: (record: PairingRecord) => void, fail!: (error: Error) => void;
  const result = new Promise<PairingRecord>((resolve, reject) => { done = resolve; fail = reject; });
  // Publication/listen can fail before the result is awaited.
  void result.catch(() => undefined);
  const server = createServer({noDelay:true}, socket => {
    if (ended || !publication || activeSocket) { socket.destroy(); return; }
    activeSocket = socket;
    attempts++;
    debugLog("pairsetup", `设备连入，第 ${attempts} 次尝试`);
    onStatus(tx("正在与设备安全配对…", "Pairing securely…"));
    const stream = wrapSocket(socket);
    const handshake = acceptPairing(new RpPairingSocket(stream, "device"), host, pin, txtRecord.name, onStatus);
    void withTimeout(handshake, 90000, "配对握手超时").then(
      record => {
        debugLog("pairsetup", "配对握手成功");
        if (ended) record.privateKey.fill(0);
        else { ended = true; done(record); }
      },
      error => {
        if (ended) return;
        debugLog("pairsetup", `第 ${attempts} 次配对握手失败`, describeError(error));
        if (attempts >= 3) stopWith(new Error(tx("配对失败次数过多，请重新开始", "Too many attempts. Start pairing again.")));
        else onStatus(tx("握手中断，请在设置中重新选择本机配对。", "Handshake interrupted. Select this device in Settings again."));
      },
    ).finally(() => { socket.destroy(); activeSocket = undefined; });
  });
  server.maxConnections = 1;
  function stopWith(error: Error) { ended = true; fail(error); }
  const cancel = () => stopWith(new Error(tx("已取消配对", "Pairing cancelled")));
  server.on("error", stopWith);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    signal.throwIfAborted();
    signal.addEventListener("abort", cancel);
    await withTimeout(new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen({host:"127.0.0.1", port:0}, () => {
        server.removeListener("error", reject);
        if (ended) server.close();
        resolve();
      });
    }), 10000, "启动配对监听超时");
    // address() 在 Unix socket 上会返回路径字符串，这里只可能是 TCP，收窄掉。
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("没有配对监听地址");
    if (ended) return await result;
    publication = await publishLocal(address.port, txtRecord, runLocal, stopWith, signal);
    if (ended) return await result;
    debugLog("pairsetup", "配对发布已就绪 · local");
    const timeout = 180000;
    onReady(Date.now() + timeout);
    onStatus(tx(`请在设置中选择“与 ${txtRecord.name} 配对”并输入 PIN`,
      `Select Pair with ${txtRecord.name} in Settings and enter the PIN.`));
    timer = setTimeout(() => {
      debugLog("pairsetup", `配对超时 · 尝试 ${attempts} 次`);
      stopWith(new Error(tx("配对超时，请重新开始或导入已有记录", "Pairing timed out. Try again or import a record.")));
    }, timeout);
    return await result;
  } finally {
    signal.removeEventListener("abort", cancel);
    ended = true;
    if (timer !== undefined) clearTimeout(timer);
    activeSocket?.destroy();
    if (server.listening) server.close();
    await publication?.stop();
  }
}
