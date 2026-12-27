"""Build reproducible Scripting packages and update only the rolling release."""

import hashlib
import json
import os
import re
import subprocess
import tempfile
import time
import unicodedata
import zipfile
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

TAG = "latest"
MARKER = "<!-- scripting-latest-v1 "
PACKAGE_EXCLUDED = {"Archive", "src", "dist"}
DISCOVERY_EXCLUDED = PACKAGE_EXCLUDED | {"Reloc-in-Scripting"}
MANIFEST = Path("scripting-repo.json")
SLUG_RE = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
TAG_RE = re.compile(r"[a-z0-9-]{1,24}")


def unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON key: {key}")
        result[key] = value
    return result


def run(*args):
    return subprocess.check_output(args, text=True).strip()


def manifest_projects():
    try:
        data = json.loads(MANIFEST.read_text(encoding="utf-8"), object_pairs_hook=unique_pairs)
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"Invalid scripting-repo.json: {exc}") from exc
    if data.get("schemaVersion") != 1 or not isinstance(data.get("scripts"), list) or not data["scripts"]:
        raise ValueError("scripting-repo.json must have schemaVersion 1 and a non-empty scripts array")

    result = {}
    slugs = set()
    for index, item in enumerate(data["scripts"]):
        if not isinstance(item, dict):
            raise ValueError(f"scripts[{index}] must be an object")
        slug = item.get("slug")
        name = item.get("path")
        if not isinstance(slug, str) or not (2 <= len(slug) <= 48) or not SLUG_RE.fullmatch(slug):
            raise ValueError(f"scripts[{index}] has an invalid slug")
        if slug in slugs:
            raise ValueError(f"duplicate slug: {slug}")
        if not isinstance(name, str) or not name or name.startswith((".", "/")) or "\\" in name or any(part in (".", "..", ".git") for part in Path(name).parts) or any(unicodedata.category(char) in ("Cc", "Cf") for char in name):
            raise ValueError(f"scripts[{index}] has an invalid path")
        if name in result:
            raise ValueError(f"duplicate path: {name}")
        tags = item.get("tags", [])
        if not isinstance(tags, list) or len(tags) > 8 or any(not isinstance(tag, str) or not TAG_RE.fullmatch(tag) for tag in tags):
            raise ValueError(f"invalid tags for {name}")
        folder = Path(name)
        if not folder.is_dir() or not (folder / "script.json").is_file():
            raise ValueError(f"missing script project: {name}")
        try:
            metadata = json.loads((folder / "script.json").read_text(encoding="utf-8"), object_pairs_hook=unique_pairs)
        except (OSError, json.JSONDecodeError) as exc:
            raise ValueError(f"invalid {name}/script.json: {exc}") from exc
        entry = metadata.get("entry") or "index.tsx"
        if not isinstance(metadata.get("name"), str) or not metadata["name"].strip():
            raise ValueError(f"{name}/script.json is missing name")
        if not isinstance(metadata.get("icon"), str) or not metadata["icon"].strip():
            raise ValueError(f"{name}/script.json is missing icon")
        if not isinstance(metadata.get("color"), str) or not metadata["color"].strip():
            raise ValueError(f"{name}/script.json is missing color")
        if not re.fullmatch(r"\d+\.\d+\.\d+", str(metadata.get("version", ""))):
            raise ValueError(f"{name}/script.json has an invalid version")
        if not isinstance(entry, str) or not (folder / entry).is_file():
            raise ValueError(f"missing entry for {name}: {entry}")
        slugs.add(slug)
        result[name] = None

    discovered = {folder.name for folder in Path(".").iterdir()
                  if not folder.name.startswith(".") and folder.name not in DISCOVERY_EXCLUDED
                  and (folder / "script.json").is_file()}
    if discovered != set(result):
        raise ValueError(f"Manifest mismatch, missing={sorted(discovered - set(result))}, extra={sorted(set(result) - discovered)}")
    return result


def projects():
    manifest_projects()
    result = {}
    for folder in sorted(Path(".").iterdir()):
        name = folder.name
        if name.startswith(".") or name in PACKAGE_EXCLUDED or not (folder / "script.json").is_file():
            continue
        if folder.is_symlink() or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", name):
            raise ValueError(f"Unsupported package name: {name}")
        result[name] = run("git", "rev-parse", f"HEAD:{name}")
    if not result:
        raise ValueError("No script projects found")
    return result


def package(folder, output):
    files = {}
    seen = set()
    for path in sorted(folder.rglob("*")):
        name = path.relative_to(folder).as_posix()
        key = unicodedata.normalize("NFC", name).casefold()
        if path.is_symlink() or "\\" in name or key in seen:
            raise ValueError(f"Unsafe or conflicting path: {path}")
        seen.add(key)
        if path.is_dir():
            continue
        data = path.read_bytes()
        if data.startswith(b"version https://git-lfs.github.com/spec/v1\n"):
            raise ValueError(f"Unresolved LFS pointer: {path}")
        files[name] = data

    entry = json.loads(files["script.json"]).get("entry") or "index.tsx"
    if entry not in files:
        raise ValueError(f"Missing entry: {folder}/{entry}")

    archive = output / f"{folder.name}.scripting"
    with zipfile.ZipFile(archive, "x") as z:
        for name, data in files.items():
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            z.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(archive) as z:
        if z.namelist() != list(files) or any(z.read(k) != v for k, v in files.items()):
            raise ValueError(f"Package verification failed: {archive}")
    return archive, "sha256:" + hashlib.sha256(archive.read_bytes()).hexdigest()


def select(folders, trees, previous, assets):
    folders = folders.strip() or "auto"
    if folders == "all":
        return sorted(trees)
    if folders != "auto":
        requested = {s.strip() for s in folders.split(",")}
        unknown = requested.difference(trees)
        if unknown:
            raise ValueError(f"Invalid script directories: {sorted(unknown)}")
        return sorted(requested)
    return sorted(
        name for name, tree in trees.items()
        if name not in previous or previous[name]["tree"] != tree
        or assets.get(name + ".scripting") != previous[name]["digest"]
    )


def release_notes(selected, removed, previous, state, head, repo, timestamp):
    # New scripts use the previous rolling tag. Never walk the entire history
    # when neither a per-script baseline nor a reachable release tag exists.
    base = None
    if any(name not in previous for name in selected):
        if run("git", "tag", "--merged", head, "--list", TAG):
            base = f"refs/tags/{TAG}"
    groups = defaultdict(list)
    for name in selected + removed:
        start = previous.get(name, {}).get("commit", base)
        if start:
            groups[start].append(name)

    lines = [f"更新于 {timestamp}（北京时间） · [{head[:7]}](https://github.com/{repo}/commit/{head})", ""]
    if selected:
        lines.extend(["更新脚本：" + "、".join(selected), ""])
    if removed:
        lines.extend(["已下架：" + "、".join(removed), ""])
    seen = set()
    for start, names in groups.items():
        revs = f"{start}..{head}"
        log = run("git", "log", "--reverse", "--format=%H%x00%B%x00", revs, "--", *names)
        parts = log.split("\0")
        for sha, message in zip(parts[::2], parts[1::2]):
            sha = sha.strip()
            if sha in seen:
                continue
            seen.add(sha)
            subject, _, body = message.strip().partition("\n")
            lines.append(f"- {subject} ([{sha[:7]}](https://github.com/{repo}/commit/{sha}))")
            if body.strip():
                lines.extend(["", *("  " + line if line else "" for line in body.strip().splitlines())])
            lines.append("")

    # Keep the last successful per-script state with the release, even on partial runs.
    metadata = MARKER + json.dumps(state, sort_keys=True, separators=(",", ":")) + " -->"
    notes = "\n".join(lines)
    if len(notes) + len(metadata) > 120000:
        notes = notes[:119000 - len(metadata)] + f"\n\n[查看更多提交](https://github.com/{repo}/commits/{head})"
    return notes + "\n\n" + metadata


def release():
    data = json.loads(run("gh", "release", "view", TAG, "--json", "tagName,body,assets,isDraft"))
    if data["tagName"] != TAG:
        raise ValueError("Unexpected release tag")
    return data


def read_state(body):
    line = body.rstrip().splitlines()[-1] if body.strip() else ""
    if not line.startswith(MARKER) or not line.endswith(" -->"):
        raise ValueError("Unrecognized latest release. Refusing to change it.")
    state = json.loads(line[len(MARKER):-4])
    for name, record in state.items():
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", name) or not re.fullmatch(
            r"[0-9a-f]{40}", record["commit"]
        ):
            raise ValueError("Invalid release metadata")
    return state


def digests(data):
    return {a["name"]: a.get("digest") for a in data["assets"] if a["state"] == "uploaded"}


def retry(action):
    for delay in (0, 3, 10, 20):
        time.sleep(delay)
        try:
            return action()
        except (subprocess.CalledProcessError, RuntimeError):
            if delay == 20:
                raise


def upload(packages):
    # Retry only missing or mismatched uploads after a partial failure.
    pending = list(packages)
    for delay in (0, 3, 10, 20):
        time.sleep(delay)
        subprocess.run(["gh", "release", "upload", TAG, *pending, "--clobber"])
        remote = retry(lambda: digests(release()))
        pending = [p for p in pending if remote.get(p.name) != packages[p]]
        if not pending:
            return
    raise RuntimeError(f"Unverified uploads: {pending}")


def verify_download(url, digest):
    data = subprocess.check_output(["curl", "-fsSL", "--max-time", "90", url])
    if "sha256:" + hashlib.sha256(data).hexdigest() != digest:
        raise RuntimeError(f"Download verification failed: {url}")


def release_has_state(data):
    try:
        read_state(data.get("body", ""))
    except (KeyError, TypeError, ValueError):
        return False
    return True


def update_release_notes(repo, title, notes):
    """Update the body through the REST API so multiline notes are not lost."""
    release_id = run("gh", "api", f"repos/{repo}/releases/tags/{TAG}", "--jq", ".id")
    payload = notes.with_name("release-patch.json")
    payload.write_text(json.dumps({
        "name": title,
        "body": notes.read_text(encoding="utf-8"),
    }, ensure_ascii=False), encoding="utf-8")
    run("gh", "api", "-X", "PATCH", f"repos/{repo}/releases/{release_id}", "--input", payload)


def recover_state(repo, trees, assets):
    """Recover the previous packaging baseline from the rolling tag."""
    try:
        commit = run("gh", "api", f"repos/{repo}/git/ref/tags/{TAG}", "--jq", ".object.sha")
    except subprocess.CalledProcessError:
        return {}
    if not re.fullmatch(r"[0-9a-f]{40}", commit):
        return {}
    return {
        name: {
            "tree": "",
            "commit": commit,
            "digest": assets[name + ".scripting"],
        }
        for name in trees
        if name + ".scripting" in assets
    }


def verify_release_notes(repo, title):
    data = json.loads(run("gh", "api", f"repos/{repo}/releases/tags/{TAG}"))
    if data.get("name") != title:
        raise RuntimeError(f"Expected release title {title!r}, got {data.get('name')!r}")
    if not release_has_state(data):
        raise RuntimeError("latest release notes were not saved with the scripting state marker")
    return data


def publish(output):
    repo = os.environ["GH_REPO"]
    head = run("git", "rev-parse", "HEAD")
    trees = projects()
    existing = run("gh", "release", "list", "--limit", "1000", "--json", "tagName",
                   "--jq", '.[] | select(.tagName == "latest") | .tagName')
    data = release() if existing else None
    assets = digests(data) if data else {}
    rebuild_state = False
    if data:
        try:
            previous = read_state(data["body"])
        except ValueError as exc:
            # The assets are still usable even if somebody cleared the release
            # description. Rebuild the state once instead of blocking all future
            # releases; this deliberately repackages every current project.
            print(f"Warning: {exc} Rebuilding latest from existing assets.", flush=True)
            previous = recover_state(repo, trees, assets)
            if previous:
                baseline = next(iter(previous.values()))["commit"]
                print(f"Recovered packaging baseline at {baseline[:7]}.", flush=True)
            rebuild_state = True
    else:
        previous = {}
    selected = select("all" if rebuild_state else os.environ.get("FOLDERS", ""), trees, previous, assets)
    removed = sorted(previous.keys() - trees.keys())
    if not selected and not removed:
        print("Nothing to publish.")
        return

    state = dict(previous)
    packages = {}
    for name in selected:
        path, digest = package(Path(name), output)
        print(path.name, digest, flush=True)
        packages[path] = digest
        state[name] = {"tree": trees[name], "commit": head, "digest": digest}
    for name in removed:
        del state[name]

    timestamp = datetime.now(ZoneInfo("Asia/Shanghai")).strftime("%Y-%m-%d %H:%M")
    title = f"Latest · {timestamp}"
    notes = output / "notes.md"
    notes.write_text(release_notes(selected, removed, previous, state, head, repo, timestamp), encoding="utf-8")
    if run("gh", "api", f"repos/{repo}/commits/main", "--jq", ".sha") != head:
        raise RuntimeError("main changed during packaging. Run again.")
    if not data:
        run("gh", "release", "create", TAG, "--draft", "--target", head,
            "--title", title, "--notes", MARKER + "{} -->")
    if packages:
        upload(packages)
    for name in removed:
        filename = name + ".scripting"
        if filename in assets:
            run("gh", "release", "delete-asset", TAG, filename, "--yes")

    draft = not data or data["isDraft"]
    if draft:
        run("gh", "release", "edit", TAG, "--target", head, "--draft=false", "--latest")
    for path, digest in packages.items():
        url = f"https://github.com/{repo}/releases/download/{TAG}/{path.name}"
        retry(lambda: verify_download(url, digest))

    if not draft:
        run("gh", "api", "-X", "PATCH", f"repos/{repo}/git/refs/tags/{TAG}",
            "-f", f"sha={head}", "-F", "force=true")
    update_release_notes(repo, title, notes)
    retry(lambda: verify_release_notes(repo, title))
    print(f"Published {len(selected)} packages, retired {len(removed)}.")


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as temp:
        publish(Path(temp))
