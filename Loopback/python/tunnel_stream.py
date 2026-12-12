import asyncio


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


async def forward_stream(inner, reader, writer):
    received = 0

    async def write_device():
        while data := await reader.read(16384):
            # PyTCP send() queues bytes without waiting for peer ACKs. Pause
            # the local reader so a large upload cannot fill memory.
            if inner.status().tx_buffer_len >= 256 * 1024:
                while inner.status().tx_buffer_len > 128 * 1024:
                    await asyncio.sleep(0.002)
            while data:
                n = await inner.send(data)
                if n <= 0:
                    raise EOFError("Device stream closed while writing")
                data = data[n:]

    async def read_device():
        nonlocal received
        while data := await inner.recv(16384):
            received += len(data)
            writer.write(data)
            await writer.drain()

    await first_finished(write_device(), read_device())
    return received
