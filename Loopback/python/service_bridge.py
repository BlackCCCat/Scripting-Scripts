"""Issue short-lived, single-use loopback channels for advertised RSD services."""
import asyncio
import hmac
import plistlib
import secrets
import socket
import time
from contextlib import suppress

from tunnel_stream import forward_stream


async def read_token(reader, plist_auth):
    # DeviceServices.connect can only write length-prefixed plists. Consume
    # the local credential here, before forwarding check-in to the device.
    if not plist_auth:
        return await reader.readexactly(64)
    size = int.from_bytes(await reader.readexactly(4), "big")
    if not 0 < size <= 1024:
        return b""
    payload = await reader.readexactly(size)
    try:
        value = plistlib.loads(payload, fmt=plistlib.FMT_BINARY)
    except plistlib.InvalidFileException:
        return b""
    if isinstance(value, dict) and isinstance(value.get("LoopbackToken"), bytes):
        return value["LoopbackToken"]
    return b""


class ServiceBridge:
    def __init__(self):
        self.tasks = set()
        self.last_close = time.monotonic()

    def _finished(self, task):
        self.tasks.discard(task)
        self.last_close = time.monotonic()

    def idle_ms(self):
        if self.tasks:
            return None
        return max(0, int((time.monotonic() - self.last_close) * 1000))

    async def open(self, create_socket, address, plist_auth=False, *, metrics=None):
        if len(self.tasks) >= 4:
            raise RuntimeError("All four service connections are in use")
        inner = create_socket()
        listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            try:
                started = asyncio.get_running_loop().time()
                await asyncio.wait_for(inner.connect(address), 12)
                if metrics is not None:
                    metrics["connectMs"] = (asyncio.get_running_loop().time() - started) * 1000
            except TimeoutError as exc:
                raise TimeoutError("RSD service connection timed out") from exc
            listener.bind(("127.0.0.1", 0))
            listener.listen(2)
            listener.setblocking(False)
            token = secrets.token_hex(32)
            port = listener.getsockname()[1]
            task = asyncio.create_task(self.serve(listener, inner, token.encode("ascii"), plist_auth, metrics))
            self.tasks.add(task)
            task.add_done_callback(self._finished)
            await asyncio.sleep(0)
            return {"port": port, "token": token}
        except BaseException:
            listener.close()
            inner.close()
            raise

    async def serve(self, listener, inner, token, plist_auth, metrics):
        writer = None
        try:
            # An expired or abandoned ScriptSession call must release its device socket.
            async with asyncio.timeout(20):
                while True:
                    sock, _ = await asyncio.get_running_loop().sock_accept(listener)
                    try:
                        reader, writer = await asyncio.open_connection(sock=sock)
                    except BaseException:
                        sock.close()
                        raise
                    try:
                        supplied = await asyncio.wait_for(read_token(reader, plist_auth), 2)
                        if hmac.compare_digest(token, supplied):
                            break
                    except (asyncio.IncompleteReadError, TimeoutError, OSError):
                        pass
                    writer.close()
                    writer = None
            listener.close()
            await forward_stream(inner, reader, writer, metrics=metrics)
        except (EOFError, TimeoutError, ConnectionError, OSError):
            pass
        finally:
            listener.close()
            inner.close()
            if writer:
                writer.close()
                with suppress(OSError):
                    await writer.wait_closed()

    async def close(self):
        tasks = list(self.tasks)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
