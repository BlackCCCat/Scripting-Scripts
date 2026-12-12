import asyncio

from pmd_pytcp.socket import IPPROTO_TCP, TCP_NODELAY

NORMAL_READ = 16 * 1024
BULK_READ = 64 * 1024
BULK_THRESHOLD = 128 * 1024
BULK_MSS = 8192
HIGH_WATER = 256 * 1024
LOW_WATER = 128 * 1024


async def first_finished(*coroutines):
    tasks = [asyncio.create_task(fn) for fn in coroutines]
    try:
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            task.result()
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


async def forward_stream(inner, reader, writer, *, metrics=None):
    read_size = NORMAL_READ

    async def write_device():
        nonlocal read_size
        bulk_bytes = 0
        while data := await reader.read(read_size):
            state = inner.status()
            # Keep control traffic and small-MSS paths on the original policy.
            # Switch once per upload. The negotiated MSS itself is never changed.
            if bulk_bytes < BULK_THRESHOLD and state.snd_mss >= BULK_MSS:
                # Small messages on long-lived control channels must never trigger the switch.
                if len(data) >= NORMAL_READ // 2:
                    bulk_bytes += len(data)
                if bulk_bytes >= BULK_THRESHOLD:
                    try:
                        inner.setsockopt(IPPROTO_TCP, TCP_NODELAY, 1)
                    except (AttributeError, OSError, ValueError):
                        pass
                    else:
                        read_size = BULK_READ
            if metrics is not None:
                metrics.update(sndMss=state.snd_mss, rcvMss=state.rcv_mss,
                               window=state.snd_wnd, readSize=read_size,
                               peakQueued=max(metrics.get("peakQueued", 0), state.tx_buffer_len))

            # PyTCP send() queues bytes without waiting for peer ACKs. Pause
            # the local reader so a large upload cannot fill memory.
            if state.tx_buffer_len >= HIGH_WATER:
                while inner.status().tx_buffer_len > LOW_WATER:
                    await asyncio.sleep(0.002)
            while data:
                n = await inner.send(data)
                if n <= 0:
                    raise EOFError("Device stream closed while writing")
                data = data[n:]

    async def read_device():
        while data := await inner.recv(read_size):
            writer.write(data)
            await writer.drain()

    await first_finished(write_device(), read_device())
