"""Manual tunnel and upload tests through the same local service bridge as clients."""
import asyncio
import plistlib
import secrets
import struct
import time
from contextlib import asynccontextmanager, suppress

MIB = 1024 * 1024
TOTAL = 32 * MIB
HEADER = struct.Struct("<8s4Q")
MAGIC = b"CFA6LPAA"
STATUS, REMOVE, OPEN, HANDLE, WRITE, CLOSE = 1, 8, 13, 14, 16, 20
NOT_FOUND = 8


class AFCError(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(f"AFC_{code}")


@asynccontextmanager
async def checked_service(channels, create_socket, address, metrics=None):
    channel = await channels.open(create_socket, address, metrics=metrics)
    reader, writer = await asyncio.open_connection("127.0.0.1", channel["port"])
    try:
        checkin = plistlib.dumps({"Request": "RSDCheckin", "Label": "Loopback", "ProtocolVersion": "2"})
        received = 0
        started = time.perf_counter()
        writer.write(channel["token"].encode("ascii") + len(checkin).to_bytes(4, "big") + checkin)
        await writer.drain()
        for expected in ("RSDCheckin", "StartService"):
            size = int.from_bytes(await reader.readexactly(4), "big")
            if not 0 < size <= MIB:
                raise ValueError("Invalid RSD check-in length")
            message = plistlib.loads(await reader.readexactly(size))
            if message.get("Request") != expected or message.get("Error") or message.get("EnableServiceSSL"):
                raise ValueError("RSD service check-in failed")
            received += 4 + size
        if metrics is not None:
            metrics.update(bytes=received, exchangeMs=(time.perf_counter() - started) * 1000)
        yield reader, writer
    finally:
        writer.close()
        with suppress(OSError, TimeoutError):
            await asyncio.wait_for(writer.wait_closed(), 1)


async def probe_service(channels, create_socket, address):
    # Use a known service. Never open a second directory handshake for a speed test.
    sample = {}
    async with asyncio.timeout(12), checked_service(channels, create_socket, address, sample):
        return {key: sample[key] for key in ("connectMs", "exchangeMs", "bytes")}


@asynccontextmanager
async def afc(channels, create_socket, address, metrics=None):
    async with checked_service(channels, create_socket, address, metrics) as (reader, writer):
        sequence = 0

        async def request(op, args, body=b""):
            nonlocal sequence
            sequence += 1
            split = HEADER.size + len(args)
            writer.write(HEADER.pack(MAGIC, split + len(body), split, sequence, op) + args)
            if body:
                writer.write(body)
            await writer.drain()
            magic, length, boundary, seq, kind = HEADER.unpack(await reader.readexactly(HEADER.size))
            if (magic != MAGIC or seq != sequence or not HEADER.size <= boundary <= length
                    or length != HEADER.size + 8):
                raise ValueError("Invalid AFC response")
            value = await reader.readexactly(8)
            if kind == STATUS and any(value):
                raise AFCError(int.from_bytes(value, "little"))
            if kind != (HANDLE if op == OPEN else STATUS):
                raise ValueError("Unexpected AFC response")
            return value

        yield request


async def measure(channels, create_socket, address, progress):
    path = f"PublicStaging/Loopback-{secrets.token_hex(16)}.tmp"
    name = path.encode() + b"\0"
    pending = False
    try:
        async with asyncio.timeout(100), afc(channels, create_socket, address, progress) as request:
            # Use one reusable block. Only count complete AFC write acknowledgements.
            block = bytes(range(256)) * (MIB // 256)
            pending = True
            mode = (3).to_bytes(8, "little")  # AFC_FOPEN_WRONLY
            try:
                handle = await request(OPEN, mode + name)
            except AFCError as exc:
                if exc.code != NOT_FOUND:
                    raise
                # A newly paired device may not have PublicStaging yet.
                # Avoid creating a persistent directory for a temporary test.
                path = path.split("/")[-1]
                name = path.encode() + b"\0"
                handle = await request(OPEN, mode + name)
            start = previous = time.perf_counter()
            for sent in range(MIB, TOTAL + 1, MIB):
                await asyncio.wait_for(request(WRITE, handle, block), 15)
                now = time.perf_counter()
                progress.update(sent=sent, seconds=now - start, peak=max(progress["peak"], 1 / (now - previous)))
                previous = now
            await request(CLOSE, handle)
            await request(REMOVE, name)
            pending = False
    finally:
        # The interrupted stream may have an unread reply. Never reuse it for cleanup.
        if pending:
            try:
                async with asyncio.timeout(16), afc(channels, create_socket, address) as cleanup:
                    await cleanup(REMOVE, name)
            except Exception as exc:
                if not isinstance(exc, AFCError) or exc.code != NOT_FOUND:
                    progress["remaining"] = path


class UploadTest:
    def __init__(self):
        self.task = None
        self.progress = {}

    async def run(self, channels, create_socket, address):
        try:
            await measure(channels, create_socket, address, self.progress)
        except TimeoutError:
            self.progress["failure"] = "timeout"
        except Exception as exc:
            self.progress["failure"] = str(exc) or type(exc).__name__
        finally:
            self.progress["done"] = True

    def start(self, channels, create_socket, address, mtu):
        if self.task and not self.task.done():
            return {"error": "Upload test already running"}
        self.progress = dict(sent=0, total=TOTAL, seconds=0, peak=0, mtu=mtu, done=False)
        self.task = asyncio.create_task(self.run(channels, create_socket, address))
        return self.progress

    async def close(self):
        if self.task and not self.task.done():
            self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
