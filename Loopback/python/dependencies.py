"""Install this script's pinned pure-Python wheels into its local import cache."""
import hashlib
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

# PyPI distribution paths and SHA-256 digests for the bundled versions.
WHEELS = (
    ("pmd_net_addr-0.0.3-py3-none-any.whl", "7d36b2ecf51004635451ccea2a3ea97a9fd564e68f03397e9635c43ff6ea417b", "e1/c8/57f5c7cb292839d182519c944fd4660ae39c5a4266691f2ef73080ea0af7"),
    ("pmd_net_proto-0.0.3-py3-none-any.whl", "8e843358bd85f43bca7358a8b6615418f4e65a94ee4cacfeed4d78e91909a98c", "16/b1/f76c04c704fd78e219095fed9a69a4e356f43c103855badc6524de181511"),
    ("pmd_pytcp-0.3.9-py3-none-any.whl", "11968973b38aeea6d748c5da91bb23e3a698f9c20f42e503e975296b6818ba06", "f2/49/4b34cff66f662d54716a6a8fa787dff0250280315005b10566ec87831d87"),
    ("typing_extensions-4.16.0-py3-none-any.whl", "481caa481374e813c1b176ada14e97f1f67a4539ce9cfeb3f350d78d6370c2e8", "49/d3/b8441a820a491ddfc024b0b0cf0393375b75ea13866d9c66727e54c2fc80"),
)


def valid(path, digest):
    return path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == digest


def package_plan():
    return [{"name": name.split("-")[0], "version": name.split("-")[1], "state": "pending"}
            for name, _, _ in WHEELS]


def install(cache, packages):
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    vendor = Path(__file__).resolve().parent / "vendor"
    paths = []
    for (name, digest, location), status in zip(WHEELS, packages):
        status["state"] = "failed"
        source_kind = "cached"
        dest = cache / name
        if not valid(dest, digest):
            source = vendor / name
            if valid(source, digest):
                source_kind = "bundled"
                data = source.read_bytes()
            else:
                source_kind = "downloaded"
                with urlopen(f"https://files.pythonhosted.org/packages/{location}/{name}", timeout=15) as response:
                    data = response.read(2 * 1024 * 1024)
            if hashlib.sha256(data).hexdigest() != digest:
                raise ValueError(f"SHA-256 mismatch for {name}")
            with NamedTemporaryFile(dir=cache, delete=False) as tmp:
                path = Path(tmp.name)
                try:
                    tmp.write(data)
                    tmp.flush()
                    os.replace(path, dest)
                finally:
                    path.unlink(missing_ok=True)
        status["state"] = source_kind
        paths.append(str(dest))
    return paths
