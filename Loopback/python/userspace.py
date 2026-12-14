"""Connect RSD and service sockets over raw IPv6 carried inside CDTunnel."""

import asyncio
import ipaddress
import json
from diagnostics import battery
from service_bridge import ServiceBridge
from upload_test import UploadTest, probe_service
from tunnel_stream import first_finished, forward_stream
import socket
from contextlib import asynccontextmanager, suppress

from pmd_net_addr import Ip6Address, Ip6IfAddr, MacAddress
from pmd_pytcp import stack
from pmd_pytcp.lib.interface_layer import InterfaceLayer
from pmd_pytcp.lib.io_backend import register_interface_fd, unregister_interface_fd
from pmd_pytcp.socket import AF_INET6, SOCK_STREAM, socket as stack_socket

LOCAL_MAC = "02:00:00:00:00:01"
PEER_MAC = "02:00:00:00:00:02"
ETH_TO_STACK = bytes.fromhex("02000000000102000000000286dd")


def configure_packet_socket(sock, mtu):
    # A burst of full-size frames can overflow Darwin's datagram queue before
    # send_packets runs. PyTCP drops ENOBUFS writes and waits for TCP recovery.
    minimum = max(65536, mtu + 14)
    for option in (socket.SO_SNDBUF, socket.SO_RCVBUF):
        size = 1024 * 1024
        while True:
            try:
                sock.setsockopt(socket.SOL_SOCKET, option, size)
                break
            except OSError:
                if size == minimum:
                    raise
                size = max(minimum, size // 2)
    sock.setblocking(False)


@asynccontextmanager
async def interface(client, server):
    mtu = client["mtu"]
    mask = int(ipaddress.IPv6Address(client["netmask"]))
    prefix = mask.bit_count()
    if mask != ((1 << prefix) - 1) << (128 - prefix) or not 1280 <= mtu <= 65535:
        raise ValueError("CDTunnel 返回的 IPv6 掩码或 MTU 无效")
    host = Ip6IfAddr(f"{client['address']}/{prefix}")
    try:
        peer, endpoint = socket.socketpair(socket.AF_UNIX, socket.SOCK_DGRAM)
    except OSError:
        # Some embedded builds support only stream UNIX pairs. Preserve packet boundaries.
        peer = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        endpoint = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            for sock in (peer, endpoint):
                sock.bind(("127.0.0.1", 0))
            peer.connect(endpoint.getsockname())
            endpoint.connect(peer.getsockname())
        except BaseException:
            peer.close()
            endpoint.close()
            raise
    with peer, endpoint:
        for sock in (peer, endpoint):
            configure_packet_socket(sock, mtu)
        register_interface_fd(endpoint)
        try:
            stack.init(sysctls={
                "icmp6.default.accept_dad": 0,
                # The inner connection is local. Avoid second-long pauses
                # on devices that only allow a small packet queue.
                "tcp.rto.min_ms": 200,
                "tcp.delayed_ack.delay_ms": 10,
            })
            try:
                idx = stack.add_interface(fd=endpoint.fileno(), layer=InterfaceLayer.L2,
                    mac_address=MacAddress(LOCAL_MAC), mtu=mtu, ip4_support=False,
                    ip6_support=True, ip6_host=host, ip6_lla_autoconfig=True, ip6_gua_autoconfig=False)
                await stack.start()
                async def wait_address():
                    while not any(entry.address == host.address for entry in stack.local_ip6_hosts()):
                        await asyncio.sleep(0.01)
                await asyncio.wait_for(wait_address(), 5)
                stack.neighbor.interface(idx).add(ip=Ip6Address(server), mac=MacAddress(PEER_MAC))
                yield peer, stack.link.interface(idx)
            finally:
                await stack.stop()
        finally:
            unregister_interface_fd(endpoint)


async def run_rsd(reader, writer, response, params, report):
    server = report["serverAddress"]
    client = response["clientParameters"]
    async with interface(client, server) as (peer, link):
        async def receive_packets():
            while True:
                header = await reader.readexactly(40)
                if header[0] >> 4 != 6:
                    raise ValueError("CDTunnel 数据帧不是 IPv6")
                body = await reader.readexactly(int.from_bytes(header[4:6], "big"))
                link.receive_frame(ETH_TO_STACK + header + body)

        async def send_packets():
            loop = asyncio.get_running_loop()
            while True:
                frame = await loop.sock_recv(peer, 65575)
                if frame[12:14] == b"\x86\xdd":
                    writer.write(frame[14:])
                    await writer.drain()

        async def exchange(role=b"R"):
            report["stage"] = "隧道内 TCP"
            inner = stack_socket(AF_INET6, SOCK_STREAM)
            try:
                await asyncio.wait_for(inner.connect((server, report["serverRSDPort"])), 12)
                report["stage"] = "本机字节流"
                local, output = await asyncio.open_connection("127.0.0.1", int(params["bridgePort"]))
                try:
                    output.write(params["token"].encode("ascii") + role)
                    await output.drain()
                    report["stage"] = "RemoteXPC"
                    await forward_stream(inner, local, output)
                finally:
                    output.close()
                    with suppress(OSError):
                        await output.wait_closed()
            finally:
                inner.close()

        async def session():
            await asyncio.wait_for(exchange(), 36)
            report["stage"] = "会话控制"
            local, output = await asyncio.wait_for(asyncio.open_connection("127.0.0.1", int(params["bridgePort"])), 5)
            channels = ServiceBridge()
            upload = UploadTest()

            async def reply(obj):
                data = json.dumps(obj).encode()
                output.write(len(data).to_bytes(4, "big") + data)
                await output.drain()
            try:
                output.write(params["token"].encode("ascii") + b"C")
                await reply({k: report[k] for k in ("serverAddress", "serverRSDPort", "tls", "cipher")})
                while True:
                    header = await local.read(1)
                    if not header:
                        return
                    size = int.from_bytes(header + await local.readexactly(3), "big")
                    if not 0 < size <= 1024:
                        raise ValueError("控制帧长度无效")
                    command = json.loads(await local.readexactly(size))
                    if command.get("op") == "idle":
                        uploading = upload.task is not None and not upload.task.done()
                        await reply({"idleMs": None if uploading else channels.idle_ms()})
                        continue
                    if command.get("op") == "checkin":
                        try:
                            result = await probe_service(channels, lambda: stack_socket(AF_INET6, SOCK_STREAM),
                                                         (server, command["port"]))
                        except TimeoutError:
                            result = {"error": "Service check-in timed out"}
                        except Exception as exc:
                            result = {"error": f"{type(exc).__name__}: {exc}"}
                        await reply(result)
                        continue
                    if command.get("op") == "refresh":
                        try:
                            await asyncio.wait_for(exchange(b"B"), 36)
                            await reply({})
                        except Exception as exc:
                            await reply({"error": f"{type(exc).__name__}: {exc}"})
                        finally:
                            report["stage"] = "会话控制"
                        continue
                    if command.get("op") == "uploadStart":
                        await reply(upload.start(channels, lambda: stack_socket(AF_INET6, SOCK_STREAM),
                                                 (server, command["port"]), client["mtu"]))
                        continue
                    if command.get("op") == "uploadStatus":
                        await reply(upload.progress)
                        continue
                    if command.get("op") == "service":
                        try:
                            result = await channels.open(lambda: stack_socket(AF_INET6, SOCK_STREAM),
                                                         (server, command["port"]), command.get("plistAuth") is True)
                        except Exception as exc:
                            result = {"error": f"{type(exc).__name__}: {exc}"}
                        await reply(result)
                        continue
                    if command.get("op") != "battery":
                        raise ValueError("未知会话命令")
                    inner = stack_socket(AF_INET6, SOCK_STREAM)
                    try:
                        result = await asyncio.wait_for(battery(inner, server, command["port"]), 18)
                        await reply(result)
                    except Exception as exc:
                        await reply({"error": f"{type(exc).__name__}: {exc}"})
                    finally:
                        inner.close()
            finally:
                await upload.close()
                await channels.close()
                output.close()
                with suppress(OSError):
                    await output.wait_closed()

        await first_finished(receive_packets(), send_packets(), session())
