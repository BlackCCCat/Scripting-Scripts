import asyncio

from pmd_pytcp.socket import IPPROTO_TCP, TCP_NODELAY

NORMAL_READ = 16 * 1024
BULK_READ = 64 * 1024
BULK_THRESHOLD = 128 * 1024
BULK_MSS = 8192
# Keep a 128 KiB gap so a smaller queue does not double wakeups.
HIGH_WATER = 256 * 1024
LOW_WATER = 128 * 1024
SMALL_HIGH_WATER = 192 * 1024
SMALL_LOW_WATER = 64 * 1024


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
        # This task is the sole writer. Between status snapshots the queue
        # can grow by at most the bytes accepted by send(). Sample every
        # read only for diagnostics, so the reported peak stays comparable.
        state = None
        queued_bound = 0
        high, low = HIGH_WATER, LOW_WATER
        while data := await reader.read(read_size):
            if state is None or metrics is not None or queued_bound >= high:
                state = inner.status()
                queued_bound = state.tx_buffer_len
                # Keep a smaller backlog on connections with small segments.
                if state.snd_mss < BULK_MSS:
                    high, low = SMALL_HIGH_WATER, SMALL_LOW_WATER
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
            if queued_bound >= high:
                while queued_bound > low:
                    await asyncio.sleep(0.002)
                    queued_bound = inner.status().tx_buffer_len
            while data:
                n = await inner.send(data)
                if n <= 0:
                    raise EOFError("Device stream closed while writing")
                queued_bound += n
                if n == len(data):
                    break
                data = data[n:]

    async def read_device():
        while data := await inner.recv(read_size):
            writer.write(data)
            await writer.drain()

    await first_finished(write_device(), read_device())
