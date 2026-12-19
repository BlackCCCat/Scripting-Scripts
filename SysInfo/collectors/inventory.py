"""Slow hardware discovery. Exclude serial numbers and UUIDs from the result."""

import json
import os
import signal
import subprocess

signal.alarm(18)


def command(*args):
    return subprocess.check_output(args, timeout=12, stderr=subprocess.DEVNULL, text=True).strip()


def inventory():
    data = {"arch": os.uname().machine, "build": os.uname().release}
    for key, field in [
        ("chip", "machdep.cpu.brand_string"),
        ("p", "hw.perflevel0.physicalcpu"),
        ("e", "hw.perflevel1.physicalcpu"),
        ("version", "kern.osversion"),
    ]:
        try:
            data[key] = command("/usr/sbin/sysctl", "-n", field)
        except subprocess.SubprocessError:
            pass
    try:
        disk = command("/usr/sbin/diskutil", "info", "/System/Volumes/Data")
        pairs = dict(line.strip().split(":", 1) for line in disk.splitlines() if ":" in line)
        data["disk"] = {
            key: pairs[key].strip()
            for key in ("File System Personality", "Protocol", "SMART Status", "Solid State")
            if key in pairs
        }
    except subprocess.SubprocessError:
        pass

    try:
        profile = json.loads(
            command(
                "/usr/sbin/system_profiler",
                "-json",
                "SPHardwareDataType",
                "SPDisplaysDataType",
                "SPPowerDataType",
            )
        )
    except (subprocess.SubprocessError, ValueError):
        data["incomplete"] = True
        return data
    for machine in profile.get("SPHardwareDataType", []):
        data["model"] = machine.get("machine_name")
        data["chip"] = machine.get("chip_type") or data.get("chip")
    gpus, screens = [], []
    for gpu in profile.get("SPDisplaysDataType", []):
        metal = gpu.get("spdisplays_mtlgpufamilysupport") or gpu.get("spdisplays_metal")
        gpus.append(
            dict(
                name=gpu.get("sppci_model", gpu.get("_name")),
                cores=gpu.get("sppci_cores"),
                metal=metal.replace("spdisplays_metal", "Metal ") if metal else None,
            )
        )
        for screen in gpu.get("spdisplays_ndrvs", []):
            screens.append(
                dict(
                    name=screen.get("_name"),
                    pixels=screen.get("_spdisplays_pixels"),
                    resolution=screen.get("_spdisplays_resolution"),
                    internal="internal" in screen.get("spdisplays_connection_type", ""),
                )
            )
    data.update(gpus=gpus, screens=screens)
    for item in profile.get("SPPowerDataType", []):
        health = item.get("sppower_battery_health_info")
        if health:
            data.update(
                cycles=health.get("sppower_battery_cycle_count"),
                health=health.get("sppower_battery_health"),
                capacity=health.get("sppower_battery_health_maximum_capacity"),
            )
        if "sppower_ac_charger_watts" in item:
            data["charger"] = item["sppower_ac_charger_watts"]
    return data


if __name__ == "__main__":
    print(json.dumps(inventory()))
