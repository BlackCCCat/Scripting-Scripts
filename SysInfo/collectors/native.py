"""Read-only Darwin bindings. Native resources are scoped to a bounded sampler process."""

import ctypes as c
import struct
from contextlib import contextmanager

P, U, Int32, S = c.c_void_p, c.c_uint32, c.c_int32, c.c_char_p
lib = c.CDLL(None)
cf = c.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
io = c.CDLL("/System/Library/Frameworks/IOKit.framework/IOKit")


def bind(library, name, result, *args):
    fn = getattr(library, name)
    fn.restype, fn.argtypes = result, args
    return fn


release_cf = bind(cf, "CFRelease", None, P)
release_io = bind(io, "IOObjectRelease", Int32, U)
task = U.in_dll(lib, "mach_task_self_").value


@contextmanager
def owned(ref, release=release_cf):
    """Balance a Create/Copy result, including early returns and failed reads."""
    try:
        yield ref
    finally:
        if ref:
            release(ref)


def release_host(port):
    bind(lib, "mach_port_deallocate", Int32, U, U)(task, port)


def string(value):
    return bind(cf, "CFStringCreateWithCString", P, P, S, U)(None, value.encode(), 0x08000100)


def text(ptr):
    buf = c.create_string_buffer(256)
    if ptr and bind(cf, "CFStringGetCString", c.c_bool, P, P, c.c_long, U)(ptr, buf, len(buf), 0x08000100):
        return buf.value.decode()
    return ""


def elements(ptr):
    if ptr:
        count = bind(cf, "CFArrayGetCount", c.c_long, P)(ptr)
        get = bind(cf, "CFArrayGetValueAtIndex", P, P, c.c_long)
        for i in range(count):
            yield get(ptr, i)


def property_ref(entry, key):
    with owned(string(key)) as name:
        return bind(io, "IORegistryEntryCreateCFProperty", P, U, P, P, U)(entry, name, None, 0)


def service(name):
    return bind(io, "IOServiceMatching", P, S)(name.encode())


def smc():
    port = U()
    entry = bind(io, "IOServiceGetMatchingService", U, U, P)(0, service("AppleSMC"))
    with owned(entry, release_io):
        if not entry or bind(io, "IOServiceOpen", Int32, U, U, U, P)(entry, task, 0, c.byref(port)):
            return
    call = bind(io, "IOConnectCallStructMethod", Int32, U, U, P, c.c_size_t, P, P)

    # AppleSMC user client, selector 2. Read metadata (9) and bytes (5) only.
    def request(cmd, key, size=0):
        src, dst = c.create_string_buffer(80), c.create_string_buffer(80)
        struct.pack_into("<I", src, 0, key)
        struct.pack_into("<I", src, 28, size)
        struct.pack_into("<B", src, 42, cmd)
        length = c.c_size_t(80)
        if call(port, 2, src, 80, dst, c.byref(length)) == 0 and not dst.raw[40]:
            return dst.raw

    def read(key):
        code = int.from_bytes(key.encode(), "big")
        info = request(9, code)
        if not info:
            return
        size, dtype = struct.unpack_from("<II", info, 28)
        if not 1 <= size <= 32:
            return
        data = request(5, code, size)
        if data:
            return dtype.to_bytes(4, "big"), data[48 : 48 + size]

    def number(key):
        answer = read(key)
        if not answer:
            return
        kind, data = answer
        if kind == b"flt " and len(data) == 4:
            return struct.unpack("<f", data)[0]
        if kind == b"sp78" and len(data) == 2:
            return int.from_bytes(data, "big", signed=True) / 256
        if kind == b"fpe2":
            return int.from_bytes(data, "big") / 4
        if kind.startswith(b"ui"):
            return int.from_bytes(data, "big")

    try:
        fans = number("FNum")
        rpm = []
        for index in range(min(int(fans or 0), 10)):
            value = number(f"F{index}Ac")
            rpm.append(value if value is not None and 0 <= value < 30000 else None)
        # Probe a small set of CPU/GPU thermal zones. Zone IDs are not core IDs.
        cpu_keys = "Te04 Te05 Te06 Te09 Te0L Te0P Te0S Tp01 Tp05 Tp09 Tp0D Tp0X Tp0f Tp17 Tp1B Tp1F Tp1J Tp1h Tp1p Tp1t Tp2H Tp4H Tp5H Tp6H Tp7H Tp8H Tp9H TC0P TC0D TC0F TC0E TCMb TCMz"
        gpu_keys = "Tg0W Tg0X Tg0e Tg0f Tg0i Tg0j Tg1g Tg1h Tg2W Tg2X Tg3Y Tg3Z Tg05 Tg0D Tg0L Tg0T TG0D TG0P"

        def zones(keys):
            result = {}
            for key in keys.split():
                temp = number(key)
                if temp is not None and 10 < temp < 125:
                    result[key] = round(temp, 1)
            return result

        watts = number("PSTR")
        return dict(
            fans=rpm if fans is not None else None,
            cpu=zones(cpu_keys),
            gpu=zones(gpu_keys),
            watts=watts if watts is not None and 0 < watts < 2000 else None,
        )
    finally:
        bind(io, "IOServiceClose", Int32, U)(port)


def registry(kind, key):
    import plistlib

    it = U()
    if bind(io, "IOServiceGetMatchingServices", Int32, U, P, P)(0, service(kind), c.byref(it)):
        return
    with owned(it, release_io):
        next_entry = bind(io, "IOIteratorNext", U, U)
        while entry := next_entry(it):
            with owned(entry, release_io), owned(property_ref(entry, key)) as ref:
                if not ref:
                    continue
                data = bind(cf, "CFPropertyListCreateData", P, P, P, Int32, U, P)(None, ref, 200, 0, None)
                with owned(data):
                    if not data:
                        continue
                    size = bind(cf, "CFDataGetLength", c.c_long, P)(data)
                    ptr = bind(cf, "CFDataGetBytePtr", P, P)(data)
                    raw = c.string_at(ptr, size)
            yield plistlib.loads(raw)


def graphics():
    return [
        dict(
            usage=d.get("Device Utilization %"),
            render=d.get("Renderer Utilization %"),
            tiler=d.get("Tiler Utilization %"),
            memory=d.get("In use system memory"),
        )
        for d in registry("IOAccelerator", "PerformanceStatistics")
    ]


def drives():
    rows = list(registry("IOBlockStorageDriver", "Statistics"))
    keys = ["Bytes (Read)", "Bytes (Write)", "Operations (Read)", "Operations (Write)"]
    if rows:
        return [sum(d.get(key, 0) for d in rows) for key in keys]


def brightness():
    cg = c.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
    ds = c.CDLL("/System/Library/PrivateFrameworks/DisplayServices.framework/DisplayServices")
    display = bind(cg, "CGMainDisplayID", U)()
    level = c.c_float()
    if not bind(ds, "DisplayServicesGetBrightness", Int32, U, P)(display, c.byref(level)):
        if 0 <= level.value <= 1:
            return round(level.value * 100)


def cpu():
    count, length, ptr = U(), U(), P()
    with owned(bind(lib, "mach_host_self", U)(), release_host) as host:
        if bind(lib, "host_processor_info", Int32, U, Int32, P, P, P)(
            host, 2, c.byref(count), c.byref(ptr), c.byref(length)
        ):
            return
    if ptr:
        try:
            if length.value == count.value * 4:
                # user, system, idle, nice
                return list(struct.iter_unpack("=4I", c.string_at(ptr, 4 * length.value)))
        finally:
            bind(lib, "vm_deallocate", Int32, U, P, c.c_size_t)(task, ptr, 4 * length.value)


def sysctl(name, length):
    buf, size = c.create_string_buffer(length), c.c_size_t(length)
    if bind(lib, "sysctlbyname", Int32, S, P, P, P, c.c_size_t)(name.encode(), buf, c.byref(size), None, 0):
        raise OSError(name)
    return buf.raw[: size.value]


def memory():
    import os

    # vm_statistics64, in natural_t units (mach/vm_statistics.h).
    size, stats = U(64), (U * 64)()
    with owned(bind(lib, "mach_host_self", U)(), release_host) as host:
        status = bind(lib, "host_statistics64", Int32, U, Int32, P, P)(host, 4, stats, c.byref(size))
    if status or size.value < 36:
        return
    page = os.sysconf("SC_PAGE_SIZE")
    app = max(0, stats[35] - stats[22]) * page
    wired, compressed = stats[3] * page, stats[32] * page
    return dict(
        used=app + wired + compressed,
        app=app,
        wired=wired,
        compressed=compressed,
        cached=(stats[34] + stats[22]) * page,
        free=stats[0] * page,
    )


def interface_name(buf, offset, length):
    index = struct.unpack_from("=H", buf, offset + 12)[0]
    # Darwin if_msghdr2 (160 bytes) followed by sockaddr_dl. Read the name
    # from the same snapshot as the counters, without a lookup per interface.
    if length >= 168:
        size, family, link_index, _, count = struct.unpack_from("=BBHBB", buf, offset + 160)
        if family == 18 and link_index == index and count and 8 + count <= size <= length - 160:
            name = buf[offset + 168 : offset + 168 + count]
            if name.isascii() and b"\0" not in name:
                return name.decode()
    # Fall back to the system lookup for other layouts.
    name = c.create_string_buffer(32)
    if bind(lib, "if_indextoname", P, U, P)(index, name):
        return name.value.decode()


def network():
    # NET_RT_IFLIST2 uses 64-bit byte counters (unlike getifaddrs on Darwin).
    query = (Int32 * 6)(4, 17, 0, 0, 6, 0)
    size = c.c_size_t()
    fetch = bind(lib, "sysctl", Int32, P, U, P, P, P, c.c_size_t)
    if fetch(query, 6, None, c.byref(size), None, 0):
        return
    size.value += 4096
    buf = c.create_string_buffer(size.value)
    if fetch(query, 6, buf, c.byref(size), None, 0):
        return
    offset, totals = 0, {}
    while offset + 4 <= size.value:
        length, _, kind = struct.unpack_from("=HBB", buf, offset)
        if length < 4 or offset + length > size.value:
            break
        if kind == 0x12 and length >= 112:
            name = interface_name(buf, offset, length)
            if name:
                totals[name] = struct.unpack_from("=QQ", buf, offset + 96)
        offset += length
    return totals
