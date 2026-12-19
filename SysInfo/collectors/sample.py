"""One bounded snapshot. Only numeric measurements and interface names cross to JS."""

import json
import os
import signal
import struct
import time

import native
import power


def snapshot(screen=False):
    data = {"time": time.time(), "load": os.getloadavg(), "errors": []}
    probes = {
        "ticks": native.cpu,
        "memory": native.memory,
        "net": native.network,
        "drives": native.drives,
        "gpu": native.graphics,
        "sensors": native.smc,
        "energy": power.energy,
        "swap": lambda: struct.unpack_from("=QQQ", native.sysctl("vm.swapusage", 32)),
        "boot": lambda: struct.unpack_from("=q", native.sysctl("kern.boottime", 16))[0],
    }
    if screen:
        probes["brightness"] = native.brightness
    for key, read in probes.items():
        try:
            value = read()
            if value is not None:
                data[key] = value
        except Exception as exc:
            data["errors"].append(key + ": " + type(exc).__name__)
    return data


def clean_abandoned(directory):
    # A force-closed window may not unmount. Only reap expired sampler sessions.
    import uuid

    if os.path.basename(os.path.dirname(directory)) != "SysInfo-sampling-v1":
        return
    cutoff = time.time() - 120
    with os.scandir(os.path.dirname(directory)) as sessions:
        for entry in sessions:
            try:
                if str(uuid.UUID(entry.name)) != entry.name.lower() or not entry.is_dir(
                    follow_symlinks=False
                ):
                    continue
                if entry.path == directory or entry.stat().st_mtime >= cutoff:
                    continue
                for name in ("pending", "result", "request"):
                    path = os.path.join(entry.path, name)
                    if os.path.isfile(path):
                        os.unlink(path)
                os.rmdir(entry.path)
            except (OSError, ValueError):
                continue


def batch(directory):
    import select
    from contextlib import ExitStack, closing

    os.umask(0o077)
    result = os.path.join(directory, "result")
    pending = os.path.join(directory, "pending")
    request = os.path.join(directory, "request")
    clean_abandoned(directory)
    with ExitStack() as resources:
        fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
        resources.callback(os.close, fd)
        flags = select.KQ_NOTE_WRITE | select.KQ_NOTE_DELETE
        watch = select.kevent(
            fd, filter=select.KQ_FILTER_VNODE, flags=select.KQ_EV_ADD | select.KQ_EV_CLEAR, fflags=flags
        )
        queue = resources.enter_context(closing(select.kqueue()))
        queue.control([watch], 0)
        screen_at = 0
        # Keep a hard limit on each worker even when the panel stays open.
        for index in range(30):
            signal.alarm(6)
            screen = time.monotonic() >= screen_at
            if screen:
                screen_at = time.monotonic() + 9.9
            sample = snapshot(screen)
            if screen:
                sample.setdefault("brightness", None)
            with open(pending, "x") as out:
                json.dump({"sample": sample, "last": index == 29}, out, allow_nan=False)
            os.replace(pending, result)
            signal.alarm(0)
            if index == 29:
                break
            while not os.path.exists(request):
                if not os.path.isdir(directory):
                    return
                if not queue.control(None, 1, 18):
                    return
            os.unlink(request)


if __name__ == "__main__":
    directory = os.getenv("SYSINFO_BATCH")
    if directory:
        try:
            batch(directory)
        except FileNotFoundError:
            if os.path.isdir(directory):
                raise
    else:
        signal.alarm(6)
        print(json.dumps(snapshot(os.getenv("SYSINFO_SCREEN") == "1"), allow_nan=False))
