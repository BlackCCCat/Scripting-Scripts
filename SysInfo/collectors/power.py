"""Cumulative joules, sampled without a persistent daemon or sudo."""

import ctypes as c
import os
import plistlib
from contextlib import ExitStack

from native import P, Int32, U, bind, cf, io, elements, service, string, text, property_ref, owned, release_io

# macOS 27 AppleCLPC report keys (CPU, GPU, package), identified by macmon.
# https://github.com/vladkens/macmon/blob/main/src/clpc.rs
KEYS = {
    "T6000CLPCv3": (0x47479059, 0x4519BF1E, 0x3C7AF4B5),
    "T6002CLPC": (0xB501816B, 0x9E2C3E8B, 0xE16C1380),
    "T6020CLPC": (0xE301CD75, 0x8F34CC7A, 0x9877104C),
    "T6022CLPC": (0x76F5FD21, 0x90624499, 0xEF56DDF3),
    "T6030CLPC": (0xBE03A01A, 0x472D6C9C, 0xD9AC8450),
    "T6031CLPC": (0xD81E0084, 0x1085F98B, 0xFC3FCE99),
    "T6032CLPC": (0xF4A21308, 0x85E80513, 0xFAA8ECC3),
    "T6041CLPC": (0x263CF1F0, 0x22E4CF59, 0xF70848A3),
    "T6050CLPC": (0xD3AB60BB, 0x27CD4CE5, 0x958CFDA5),
    "T6050dCLPC": (0x18B3010E, 0xEDECA11A, 0x9EE79A95),
    "T8103CLPCv3": (0x2CDD31F2, 0x21BECF42, 0xD6858D06),
    "T8112CLPC": (0xB5435137, 0x638D9D52, 0x824BCAD4),
    "T8122CLPC": (0x54B51C99, 0xCE2DD9DC, 0x9709CB31),
    "T8132CLPC": (0x4A854D94, 0x3B3E3B79, 0x6AB990D0),
    "T8140CLPC": (0x9BF54436, 0xEF70589C, 0x7F14616C),
    "T8142CLPC": (0x43708744, 0x6A010933, 0xA65AB9A8),
    "T8152CLPC": (0x485D4BFC, 0x11784654, 0xF6ED063B),
}


def clpc():
    entry = bind(io, "IOServiceGetMatchingService", U, U, P)(0, service("AppleCLPC"))
    driver = c.c_uint64()
    with owned(entry, release_io):
        if not entry or bind(io, "IORegistryEntryGetRegistryEntryID", Int32, U, P)(entry, c.byref(driver)):
            return
        with owned(property_ref(entry, "CFBundleIdentifier")) as identifier:
            keys = KEYS.get(text(identifier).split("Apple")[-1])
    if not keys:
        return
    entries = []
    for key, index, name in zip(keys, (16, 25, 9), ("CPU Energy", "GPU Energy", "Package Energy")):
        # IOReport scalar, power category, one element, nanojoules.
        entries.append(
            dict(
                DriverID=driver.value,
                DriverName="AppleCLPC",
                IOReportGroupName="CLPC",
                IOReportSubGroupName="Energy Counters",
                IOReportChannelInfo={"IOReportChannelUnit": (3 << 56) | (118 << 32)},
                LegendChannel=[(index << 32) | key, 0x100020001, name],
            )
        )
    raw = plistlib.dumps({"IOReportChannels": entries}, fmt=plistlib.FMT_BINARY)
    data = bind(cf, "CFDataCreate", P, P, c.c_char_p, c.c_long)(None, raw, len(raw))
    with owned(data):
        if not data:
            return
        return bind(cf, "CFPropertyListCreateWithData", P, P, P, U, P, P)(None, data, 1, None, None)


def energy():
    report = c.CDLL("/usr/lib/libIOReport.dylib")
    channels = clpc() if os.environ.get("SYSINFO_MAJOR") == "27" else None
    source = "CLPC" if channels else "Energy Model"
    if not channels:
        with owned(string(source)) as group:
            channels = bind(report, "IOReportCopyChannelsInGroup", P, P, P, U, U, U)(group, None, 0, 0, 0)
    if not channels:
        return
    with ExitStack() as resources:
        resources.enter_context(owned(channels))
        subscribed = P()
        sub = bind(report, "IOReportCreateSubscription", P, P, P, P, U, P)(
            None, channels, c.byref(subscribed), 0, None
        )
        resources.enter_context(owned(subscribed))
        resources.enter_context(owned(sub))
        if not sub or not subscribed:
            return
        sample = bind(report, "IOReportCreateSamples", P, P, P, P)(sub, subscribed, None)
        if not sample:
            return
        resources.enter_context(owned(sample))
        with owned(string("IOReportChannels")) as key:
            entries = bind(cf, "CFDictionaryGetValue", P, P, P)(sample, key)
        return read_energy(report, entries, source)


def read_energy(report, entries, source):
    name = bind(report, "IOReportChannelGetChannelName", P, P)
    units = bind(report, "IOReportChannelGetUnitLabel", P, P)
    value = bind(report, "IOReportSimpleGetIntegerValue", c.c_int64, P, Int32)
    result = {"source": source}
    for entry in elements(entries):
        key = {"CPU Energy": "cpu", "GPU Energy": "gpu", "Package Energy": "package"}.get(text(name(entry)))
        if key:
            scale = {"nJ": 1e-9, "uJ": 1e-6, "mJ": 1e-3, "J": 1}.get(text(units(entry)))
            raw = value(entry, 0)
            if scale and raw >= 0:
                result[key] = result.get(key, 0) + raw * scale
    return result
