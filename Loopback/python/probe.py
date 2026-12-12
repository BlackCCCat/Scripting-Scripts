"""Keep one PSK-authenticated CDTunnel open until the RemoteXPC exchange finishes."""

import asyncio
import base64
import ipaddress
import json
import os
import sys
from contextlib import suppress
from dependencies import package_plan, resolve

MAGIC = b"CDTunnel"
TIMEOUT = 10


async def handshake(reader, writer):
    body = json.dumps({"type": "clientHandshakeRequest", "mtu": 16000}).encode("ascii")
    writer.write(MAGIC + len(body).to_bytes(2, "big") + body)
    await writer.drain()
    header = await reader.readexactly(10)
    if header[:8] != MAGIC:
        raise ValueError("CDTunnel 帧头不匹配")
    response = json.loads(await reader.readexactly(int.from_bytes(header[8:], "big")))
    if not isinstance(response, dict) or response.get("type") != "serverHandshakeResponse":
        raise ValueError("设备未返回 serverHandshakeResponse")
    port = response.get("serverRSDPort")
    if type(port) is not int or not 1 <= port <= 65535:
        raise ValueError("serverRSDPort 缺失或超出端口范围")
    return response


async def exchange(ctx, params, report):
    import socket
    from userspace import run_rsd

    report["stage"] = "隧道监听 TCP"
    raw = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    raw.setblocking(False)
    with raw:
        await asyncio.wait_for(asyncio.get_running_loop().sock_connect(raw, (params["host"], int(params["port"]))), TIMEOUT)
        report["stage"] = "TLS-PSK"
        reader, writer = await asyncio.open_connection(sock=raw, ssl=ctx, server_hostname="", ssl_handshake_timeout=TIMEOUT)
        try:
            tls = writer.get_extra_info("ssl_object")
            report.update(tls=tls.version(), cipher=tls.cipher()[0], stage="CDTunnel")
            response = await asyncio.wait_for(handshake(reader, writer), TIMEOUT)
            report.update(serverAddress=str(ipaddress.IPv6Address(response["serverAddress"])),
                          serverRSDPort=response["serverRSDPort"], stage="用户态 IPv6")
            await run_rsd(reader, writer, response, params, report)
        finally:
            writer.close()
            with suppress(OSError, TimeoutError):
                await asyncio.wait_for(writer.wait_closed(), 1)


def probe(params):
    report = {"ok": False, "packages": package_plan(), "stage": "Python / OpenSSL", "python": sys.version.split()[0]}
    try:
        import ssl

        report["openssl"] = ssl.OPENSSL_VERSION
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        ctx.minimum_version = ctx.maximum_version = ssl.TLSVersion.TLSv1_2
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        if not getattr(ssl, "HAS_PSK", False) or not hasattr(ctx, "set_psk_client_callback"):
            raise RuntimeError("Embedded Python ssl has no PSK client callback")
        ctx.set_ciphers("PSK")
        preflight = params.get("mode") == "preflight"
        key = bytes(32) if preflight else base64.b64decode(params["psk"], validate=True)
        if len(key) != 32:
            raise ValueError("Invalid session PSK length")
        ctx.set_psk_client_callback(lambda hint: (None, key))
        report["stage"] = "用户态 TCP 依赖"
        paths = resolve(params["cache"], report["packages"])
        missing = [pkg["name"] for pkg in report["packages"] if pkg["state"] == "pending"]
        if missing:
            if preflight:
                return report
            raise ImportError("Missing Python packages: " + ", ".join(missing))
        sys.path[:0] = paths
        try:
            from userspace import run_rsd  # verify imports before opening the one-shot listener
            if not preflight:
                asyncio.run(exchange(ctx, params, report))
        finally:
            for path in paths:
                sys.path.remove(path)
        report["ok"] = True
    except Exception as exc:
        report["error"] = f"{type(exc).__name__}: {exc}"
    return report


if __name__ == "__main__":
    print("CDTUNNEL_RESULT=" + json.dumps(probe(json.loads(os.environ["SCRIPTING_QUERY_PARAMETERS"])), ensure_ascii=False))
