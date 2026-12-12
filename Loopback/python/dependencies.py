"""Check the shared environment, Loopback's pip target and older verified wheel caches."""
import hashlib
from importlib import invalidate_caches, metadata, util
from importlib.machinery import PathFinder
from pathlib import Path

# All four dependencies are pure Python. Pin the whole set for pip --no-deps.
PACKAGES = (
    ("pmd_net_addr", "0.0.3", "7d36b2ecf51004635451ccea2a3ea97a9fd564e68f03397e9635c43ff6ea417b"),
    ("pmd_net_proto", "0.0.3", "8e843358bd85f43bca7358a8b6615418f4e65a94ee4cacfeed4d78e91909a98c"),
    ("pmd_pytcp", "0.3.9", "11968973b38aeea6d748c5da91bb23e3a698f9c20f42e503e975296b6818ba06"),
    ("typing_extensions", "4.16.0", "481caa481374e813c1b176ada14e97f1f67a4539ce9cfeb3f350d78d6370c2e8"),
)


def package_plan():
    return [{"name": name, "version": version, "state": "pending"}
            for name, version, _ in PACKAGES]


def installed(name, version):
    try:
        return util.find_spec(name) is not None and metadata.version(name) == version
    except metadata.PackageNotFoundError:
        return False


def resolve(cache, packages):
    cache = Path(cache)
    target = str(cache / "site-packages")
    invalidate_caches()
    paths = []
    next_requirement = None
    for (name, version, digest), status in zip(PACKAGES, packages):
        wheel = cache / f"{name}-{version}-py3-none-any.whl"
        if wheel.is_file() and hashlib.sha256(wheel.read_bytes()).hexdigest() == digest:
            paths.append(str(wheel))
            status["state"] = "cached"
            continue
        spec = PathFinder.find_spec(name, [target])
        if spec and spec.origin and any(dist.version == version for dist in
                                       metadata.distributions(name=name, path=[target])):
            if target not in paths:
                paths.append(target)
            status["state"] = "installed"
        elif spec is None and installed(name, version):
            status["state"] = "installed"
        elif next_requirement is None:
            # Each pip invocation installs one package. Re-scan before advancing.
            next_requirement = f"{name}=={version} --hash=sha256:{digest}\n"

    if next_requirement:
        cache.mkdir(parents=True, exist_ok=True)
        (cache / "requirements.txt").write_text(next_requirement, encoding="utf-8")
    return paths
