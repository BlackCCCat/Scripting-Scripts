# Loopback

Loopback manages iOS pairing and shares active connections with other scripts. It supports Lockdownd Direct and four RemotePairing engines — WASM, Python CDTunnel, rsd-sdk and native RSD.

The script stores pairing credentials **only in its own Keychain**. It never returns a pairing record, private key, PSK, or pairing file to another script.

## User flow

Run Loopback manually from Scripting or launch it via `Script.run` to open its pairing UI. If a pairing already exists, the same page shows the current record and connection controls. The UI supports PIN pairing and importing/exporting pairing files.

The pairing page opens on **RP Pairing** or **Lockdownd** according to the selected connection method. Changing the record tab does not change how Loopback connects. Pairing requests from other scripts open RP by default. The four RP tunnel engines keep their own settings.

Loopback checks the entire file offline before asking to replace a record. RP requires a host identifier, a device UDID, a device IRK, and a matching Ed25519 key pair. Import signs and verifies a local message and checks the optional host IRK. Older files missing required fields cannot be reimported. Existing records are unchanged.

Lockdownd supports import, a record summary and removal. Loopback checks certificate format, validity dates and the host private key. When a root certificate is present, it also verifies the root, host and device signatures and checks the optional root private key. Without the root certificate the issuer cannot be verified. Offline checks cannot confirm device trust.

A composite XML or binary plist (up to 2 MB) for one device can update either record or both. Failure in either part or conflicting device identifiers blocks all writes. Each record has a separate private Keychain item. RP exports exclude Lockdownd data.

**Connection Settings → Connection Method → Lockdownd Direct** selects the saved Lockdownd record. Use **Verify Once** on the home screen to check device trust. Switching methods preserves the RP engine, loopback source, address and port.

**Pair on This Device** is experimental. It requires Python in Scripting and uses only the standard library. Enable Developer Mode, disconnect any existing tunnel, and select Pair Device → Pair on This Device. When the six-digit PIN appears, go to Settings → Privacy & Security → Developer Mode and select Pair with Scripting Loopback. Some versions list this under Developer → Pairing. Enter your device passcode and the PIN when prompted.

If the system reports `localhost`, Loopback resolves its Bonjour hostname when you open the pairing page and again when you start pairing. Allow Local Network access. A randomly named service is visible on the local network. Preflight stops it immediately after lookup. During pairing it stays registered until the handshake ends, you cancel, or the attempt times out. Only redacted results are logged. You still need to tap **Pair on This Device** and confirm in Settings.

Pairing temporarily uses the selected keep-alive mode even when tunnel keep-alive is off. The default is coarse location without reading coordinates, with audio as a fallback. The PIN appears on the pairing page and Dynamic Island. If Live Activities are unavailable, Loopback tries a notification. Cancelling, leaving the page, completing the handshake or reaching the three-minute timeout stops publication and clears the PIN. The Keychain record changes only after the connection is verified. You can also import an existing record.

Invocation and pairing behavior:

- A ScriptSession cold start or a service-originated resume does not automatically open the UI.
- Only a user-originated resume reopens the page when needed; an already visible page is reused rather than duplicated.
- Use − to minimize and keep serving clients. × exits the script. Choose **RSD Method** on the home page. Once connected, search **RSD Services** by name or port. Open **Speed Tests** for measurements and **Script API** for the command list.
- For an already paired device, `ensureTunnel` opens a tunnel directly when needed without opening the UI.
- If no pairing exists, `ensureTunnel` opens or reuses the pairing page and waits up to 120 seconds for the pairing record to be saved successfully before opening the tunnel. Successful pairing does not require closing the page.
- Closing the page while still unpaired returns `not_paired` to the waiting `ensureTunnel` call.
- **Connection Settings → Background** has two independent options, both off by default. **Exit When Idle** waits 1, 3, 5 or 10 minutes (default 1) while connected with the page hidden. Open WASM, Python and rsd-sdk channels prevent exit. The timer restarts when the last channel closes. Status checks do not reset it. Native RSD checks and releases only Loopback’s own handle. The Home tab disconnects without exiting.
- **Background Keep-Alive** uses Location by default or Audio if selected. When enabled, it requests the selected resource only while connected and releases it on disconnect or exit. Loopback requests coarse location (about 3 km when used alone) without reading or storing coordinates. Other active location requests may affect the accuracy used by the system. iOS can still suspend the script and delay exit. Pairing uses a separate temporary request.
- After pairing, minimize the page if desired. Other scripts can call `ensureTunnel` and then attach their own RSD tunnel handle.
- `status` and `releaseTunnel` never open the UI.

The language picker is at the bottom of the home page. System Default selects Chinese for Chinese locales and English otherwise.

## VPN preparation

Choose **Connection Settings → Connection Method** for the RP tunnel:

- **Scripting**: before creating a new device session, Loopback checks LocalDevVPN, enables it if needed, starts Scripting's VPN when disconnected, and waits up to 30 seconds for LocalDevVPN readiness. First use may require VPN permission. Starting Scripting's VPN may replace an external VPN.
- **External VPN**: Loopback does not start, stop, or reconfigure Scripting's VPN. Configure local reflection in your external VPN tool yourself.

Existing live sessions and ready RSD tunnels are reused without changing VPN settings. New pairing verification also goes through VPN preparation before connecting. Closing the UI or releasing Loopback's RSD handle never stops the VPN. The VPN state API reports Scripting's VPN, not arbitrary third-party VPNs. A preparation timeout does not undo a native operation already accepted.

## Public ScriptSession service

Loopback registers one serial public service with `ScriptSession.serve`. Commands are JSON-only:

| Command | Result | UI |
| --- | --- | --- |
| `status` | `paired`, `tunnel_open`, or `not_paired` | Never opens UI |
| `ensureTunnel` | Ensures Loopback's own tunnel handle is ready; if unpaired, waits up to 120 seconds for a successfully saved pairing record before opening the tunnel; closing the page while unpaired returns `not_paired` | If unpaired, opens or reuses the pairing page; success does not require closing it. If paired, never opens UI |
| `releaseTunnel` | Releases Loopback's own handle | Never opens UI |
| `listServices` | Returns the service directory. Set `refresh: true` to refresh it. | Never opens UI |
| `openServiceChannel` | Resolves an advertised service for the client. | Never opens UI |
| `developerImageStatus` | Returns the developer-image cache state; no device connection | Never opens UI |
| `downloadDeveloperImage` | Starts or reuses a background download and returns immediately; poll `developerImageStatus` for progress | Never opens UI |
| `ensureDeveloperImage` | Downloads when needed and installs the image; returns `not_paired` when not paired | Never opens UI |

The recommended total client timeout is `180000` ms to allow for pairing and tunnel preparation. The service processes commands serially, so concurrent calls also queue; a client timeout does not cancel work already accepted by Loopback.

### Build compatibility

**Automatic** tries WASM, Python, rsd-sdk, then native RSD when no measurements exist. It skips unavailable methods. Manual selection persists and never falls back. Automatic retries can only occur during setup, using fresh pairing verification and a new listener. An active transfer is never moved or resubmitted.

- **WASM · smoltcp** uses `node:tls` with TLS 1.2 PSK and the smoltcp module embedded in `kit/wasm/stackBytes.ts` for IPv6 TCP. The host needs WebAssembly and PSK callbacks. Use **Verify Once** to check the handshake.
- **Python · CDTunnel** uses Python OpenSSL and pmd_pytcp.
- **rsd-sdk · TypeScript** uses the npm package’s Scripting adapter and `openTunnel` for TLS-PSK and IPv6 TCP. It shares Loopback’s pairing, RemoteXPC handshake and directory, without Python or WebAssembly. Loopback checks the package when selected or reached by Automatic. If missing, it runs `npm install rsd-sdk@0.1.3` through `Shell.run` in the script directory. The setup sheet closes after the adapter loads and offers Retry on failure. Status queries never install packages.
- **Native RSD** uses `DeviceServices` or the legacy `VPN.localDevVPN` API. Select this explicitly to mount a developer image.

To compare performance, run **Speed Tests → Upload Test** once each in WASM, Python and rsd-sdk with the same VPN source. Disconnect and return to **Automatic**. It favors the higher average from each engine’s latest complete, cleaned-up upload for the current Scripting version. A single measured method takes precedence. Repeat after changing networks.

All transports share the VPN source, address and pairing port in **Connection Settings**. Choose **External VPN** for external reflection. Disconnect before changing the method or these settings. After pairing, **Connect** shows the service directory and lets other scripts reuse the tunnel. **Verify Once** releases the test connection when finished. Python mode also offers package checks.

In WASM, Python and rsd-sdk modes, **Tunnel Speed Test** measures TCP connection and service check-in using the advertised AFC service. If AFC is unavailable, it checks in with the diagnostics service without requesting diagnostics. This test does not repeat the RemoteXPC directory handshake or refresh the shared directory. **Test Upload Speed** is a separate manual test that writes a uniquely named 32 MiB temporary file over one AFC connection. Average and peak rates include acknowledgements for each 1 MiB write. Loopback removes the file after the test and retries cleanup on a fresh connection after an interruption. Run the test while other transfers are idle. It uses one service channel and temporary device storage.

The Python bridge uses the negotiated send MSS and observed traffic to select its read limit. On large-MSS connections, 128 KiB of bulk traffic can trigger 64 KiB reads and TCP_NODELAY. Small segments and control requests keep 16 KiB reads. All paths retain queue backpressure.

The home page checks dependencies automatically on first use of Python mode. A sheet opens for missing packages and shows how many are ready. Choose **View Installation Progress** on the home page if you hide it. It closes on success and offers **Retry** on failure. Checks reuse verified legacy cache files and matching local packages. For missing packages, Loopback runs `pip install` through `Shell.run` with pinned versions and SHA-256 hashes, then verifies imports in the tunnel's Python interpreter. Initial installation requires network access and Shell permission. The private installation works offline. WASM and native RSD require no Python packages.

`status` and `ensureTunnel` report `engine`, `backend` and an active `sessionId`. The three local engines (`wasm`, `python` and `sdk`) report `backend: "python"` to preserve the authenticated localhost protocol for existing clients. Copy `client/loopback.ts` into your script. Pass the result of `openLoopback()` to `attachLoopbackTunnel(state)` for directory lookup and byte streams on all transports. Close the client handle when finished. Local channels end when Loopback exits or releases its session. Image installation and the following `DeviceServices.openRSDSession` example require native RSD.

### Device services and IPA Tool

Copy all three files in `client/` for the device service adapter. Pass the full `ensureTunnel` response to `attachDeviceTunnel(state)`. Close each operation's handle independently. Use `connect` for bytes or Data and `openSession(plist)` with a codec supporting binary output and XML/binary input.

Native RSD uses the host session directly. Each CDTunnel implementation authenticates a local channel once per service. It uses `DeviceServices.connect` and host AFC upload where available. The portable AFC fallback uploads chunks unchanged, without converting LZFSE ZIP entries. Streaming uses separate control and data connections. If the installation result is unknown, check the device before retrying.

Example native client:

```ts
import { attachNativeLoopbackTunnel } from "./loopback";

// Script B: copy client/loopback.ts first. ScriptSession and DeviceServices are globals.
async function main() {
  const state = await ScriptSession.call<{
    status: "paired" | "tunnel_open" | "not_paired" | "unsupported" | "error";
    ready?: boolean;
    backend?: "native" | "python";
    supported?: boolean;
    missing?: string[];
    message?: string;
  }>({
    name: "Loopback",
    message: { command: "ensureTunnel" },
    timeout: 180000,
  });

  // This build has no VPN / RSD APIs: show what Loopback returned and stop.
  if (state.status === "unsupported") {
    console.log(state.message, state.missing);
    return;
  }

  if (state.status !== "tunnel_open" || state.ready !== true) {
    throw new Error(state.message ?? `Loopback is not ready: ${state.status}`);
  }

  // The reply is only an acknowledgement. B owns a separate native handle.
  if (state.backend === "python") throw new Error("Native RSD required");
  const tunnel = await attachNativeLoopbackTunnel();
  if (!tunnel) throw new Error("The tunnel is no longer ready");

  try {
    const services = await tunnel.listServices({ refresh: true });
    const name = "com.apple.mobile.diagnostics_relay.shim.remote";
    if (!services.some(service => service.name === name)) {
      throw new Error(`Service not found: ${name}`);
    }

    const session = await DeviceServices.openRSDSession(tunnel);
    try {
      const service = await session.openService({ serviceName: name });
      try {
        await service.connection.writePlist({
          Request: "IORegistry",
          EntryClass: "IOPMPowerSource",
        });
        const response = await service.connection.readPlist({ timeout: 30000 });
        if (response === null) throw new Error("The device closed the service");
        console.log(response);
      } finally {
        await service.close();
      }
    } finally {
      await session.close();
    }
  } finally {
    // B releases only B's handle. Do not call releaseTunnel here.
    await tunnel.close();
  }
}

void main().catch(console.error);
```

A reusable client wrapper is available at `client/loopback.ts`:

```ts
import {
  attachLoopbackTunnel,
  loopbackStatus,
  openLoopback,
} from "./kit/loopback";

let state = await loopbackStatus();
if (state.status !== "tunnel_open") state = await openLoopback();
if (state.status !== "tunnel_open") throw new Error(state.message ?? state.status);

const tunnel = await attachLoopbackTunnel(state);
if (!tunnel) throw new Error("Loopback tunnel unavailable");
try {
  console.log(await tunnel.listServices());
} finally {
  await tunnel.close();
}
```

## Developer image (cache, download and install)

Loopback manages the five developer-image files (BuildManifest, Image.dmg, trustcache, cryptex_info, root_hash) and installs them when needed. The entry is **Developer Image** on the home page:

- Files are cached in `Loopback/DDI` under the app Documents directory, isolated from SideInstaller's `Documents/DDI`; downloads use a DownloadManager background queue.
- The page shows `n/5`, total size and download progress. Deleting cached files does not unmount an image already installed on the device.
- The default source matches SideInstaller. The page can override it with any `https://` mirror; changing it clears old download records but keeps downloaded files.
- Downloads do not use cellular data by default.
- **Installation requires iOS 26.4+**. If files are missing, `ensureDeveloperImage` downloads them automatically, checks whether an image is already installed/mounted, reads device identifiers, requests the Apple ticket, installs, verifies, and refreshes the RSD service table. The image stays until the device restarts.

When another script needs the image, call the automatic entry instead of asking the user to tap a button:

```ts
import { ensureLoopbackImageFiles, ensureLoopbackDeveloperImage } from "./kit/loopback";

// Prepare only the cache: missing files are downloaded and polled automatically.
const cache = await ensureLoopbackImageFiles();

// Check and install: missing files are downloaded automatically too; use timeout 300000.
const image = await ensureLoopbackDeveloperImage();
if (!image.ready) throw new Error(image.message ?? image.status);
```

`ensureDeveloperImage` occupies Loopback's serial service while it runs; other commands queue. After success, callers should still call `tunnel.listServices({ refresh: true })` themselves. Use `developerImageStatus` / `downloadDeveloperImage` separately only for progress or background prefetching.

When per-script permissions are enabled, allow `fileSystem`; the compatibility check, download/delete and install actions request it.

Note: if Loopback was started by `Script.run({ singleMode: true })` or another script under “run without permissions”, that instance may still be unable to access files. Open Loopback manually from Scripting and allow `fileSystem` in the script permissions. This is a one-time grant; later automatic calls download without prompting.

## Ownership and cleanup

Loopback owns the handle it creates or attaches. A client script owns the handle returned by `attachRSDTunnel()`.

- B closes its service with `service.close()`.
- B closes its `RSDSession` with `session.close()`.
- B closes its own tunnel handle with `tunnel.close()`.
- B must not call Loopback's `releaseTunnel` during normal cleanup.
- Call `releaseTunnel` only when you explicitly want Loopback to release its own handle.
- Closing one handle does not close other scripts' handles.
- The last native handle is reclaimed after its connections are closed.

`ScriptSession.call` timeouts do not roll back work already accepted by Loopback. `ScriptSession.serve` is serial, so concurrent `ensureTunnel` requests are queued and reuse the same ready handle.

## Security boundary

Pairing records contain private credentials. They remain in Loopback's Keychain and are used only by Loopback's pairing/tunnel implementation. Clients use the shared client wrapper and never need pairing data.

The shared Storage domain may contain non-secret connection settings and an informational tunnel-holder marker, but it must not contain pairing credentials.

## Files

- `index.tsx`: UI entry and ScriptSession service.
- `core/i18n.ts`: locale selection and bilingual helper.
- `client/loopback.ts`: client-side ScriptSession and attach wrapper.
- `core/pairing.ts`: Keychain-only pairing storage and import/export.
- `kit/session.ts`: pairing, tunnel creation, and native RSD service discovery.
- `kit/hub.ts`: the single Loopback-owned session.
- `kit/ddi/cache.ts`: developer-image file list, cache detection, download queue and source URL.
- `kit/ddi/install.ts`: check/download/ticket/install/verify orchestration.
- `kit/ddi/manifest.ts`, `tss.ts`, `cryptexd.ts`, `mounter.ts`: image protocol implementation.
- `kit/remoteXpc.ts`, `core/http2frames.ts`: service-port RemoteXPC and flow control.
- `kit/developerImage.ts`: cache/install state machine shared by the page and service commands.
- `pages/`: pairing, compatibility, settings, developer image, and shared UI.

See [README-zh.md](README-zh.md) for the Chinese version.
