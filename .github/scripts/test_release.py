import json
import tempfile
import unittest
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import call, patch

import release


class ReleaseTests(unittest.TestCase):
    def test_manifest_matches_all_publishable_projects(self):
        manifest = release.manifest_projects()
        expected = {
            path.parent.name for path in Path(".").glob("*/script.json")
            if not path.parent.name.startswith(".")
            and path.parent.name not in {"Archive", "src", "dist", "Reloc-in-Scripting"}
        }
        self.assertEqual(set(manifest), expected)
        self.assertNotIn("Archive/WLOC-Helper", manifest)
        self.assertNotIn("Reloc-in-Scripting", manifest)
        self.assertNotIn("src", manifest)

    def test_partial_run_does_not_advance_other_scripts(self):
        trees = {"WLOC": "new", "Loopback": "new"}
        state = {name: {"tree": "old", "digest": "old"} for name in trees}
        assets = {name + ".scripting": "old" for name in trees}
        self.assertEqual(release.select("WLOC", trees, state, assets), ["WLOC"])
        state["WLOC"] = {"tree": "new", "digest": "new"}
        assets["WLOC.scripting"] = "new"
        self.assertEqual(release.select("auto", trees, state, assets), ["Loopback"])
        self.assertEqual(release.select("all", trees, state, assets), sorted(trees))
        self.assertEqual(release.select("WLOC, Loopback", trees, state, assets), sorted(trees))
        for invalid in ("Archive", "../WLOC", "WLOC,Unknown", "src"):
            with self.assertRaises(ValueError):
                release.select(invalid, trees, state, assets)

    def test_repair_missing_or_corrupt_packages(self):
        trees = {"A": "tree"}
        state = {"A": {"tree": "tree", "digest": "abc"}}
        self.assertEqual(release.select("", trees, state, {"A.scripting": "abc"}), [])
        for assets in ({}, {"A.scripting": "wrong"}):
            self.assertEqual(release.select("auto", trees, state, assets), ["A"])

    def test_missing_release_state_is_detected_for_rebuild(self):
        self.assertFalse(release.release_has_state({"body": ""}))
        self.assertFalse(release.release_has_state({"body": "manually edited notes"}))
        self.assertTrue(release.release_has_state({"body": release.MARKER + "{} -->"}))

    def test_recover_state_uses_rolling_tag_as_baseline(self):
        with patch.object(release, "run", return_value="a" * 40):
            state = release.recover_state(
                "demo/repo",
                {"A": "current-tree", "B": "current-tree"},
                {"A.scripting": "sha256:a"},
            )
        self.assertEqual(state, {
            "A": {"tree": "", "commit": "a" * 40, "digest": "sha256:a"},
        })

    def test_new_script_uses_latest_without_advancing_other_baselines(self):
        head = "b" * 40
        previous = {"Existing": {"commit": "a" * 40}}
        with patch.object(release, "run", side_effect=["latest", "", ""]) as run:
            release.release_notes(["Existing", "New"], [], previous, {}, head, "demo/repo", "now")
        log = ("git", "log", "--reverse", "--format=%H%x00%B%x00")
        self.assertEqual(run.call_args_list, [
            call("git", "tag", "--merged", head, "--list", "latest"),
            call(*log, "a" * 40 + ".." + head, "--", "Existing"),
            call(*log, "refs/tags/latest.." + head, "--", "New"),
        ])

    def test_first_publish_does_not_replay_history(self):
        head = "b" * 40
        with patch.object(release, "run", return_value="") as run:
            notes = release.release_notes(["New"], [], {}, {}, head, "demo/repo", "now")
        run.assert_called_once_with("git", "tag", "--merged", head, "--list", "latest")
        self.assertIn("更新脚本：New", notes)

    def test_archive_layout_and_reproducibility(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            script = root / "Demo"
            script.mkdir()
            (script / "script.json").write_text('{"version":"1.2.3"}')
            with self.assertRaises(ValueError):
                release.package(script, root)
            (script / "index.tsx").write_text("hello")
            path, digest = release.package(script, root)
            with zipfile.ZipFile(path) as z:
                self.assertEqual(z.namelist(), ["index.tsx", "script.json"])
                self.assertEqual(json.loads(z.read("script.json"))["version"], "1.2.3")
            path.unlink()
            self.assertEqual(release.package(script, root)[1], digest)

    def test_unchanged_auto_run_does_not_refresh_title(self):
        state = {"Keep": {"commit": "a" * 40, "tree": "tree", "digest": "sha256:123"}}
        data = {
            "body": release.MARKER + json.dumps(state) + " -->",
            "assets": [{"name": "Keep.scripting", "state": "uploaded", "digest": "sha256:123"}],
        }
        with tempfile.TemporaryDirectory() as tmp, patch.object(release, "run", return_value="latest"), \
                patch.object(release, "release", return_value=data), \
                patch.object(release, "projects", return_value={"Keep": "tree"}), \
                patch.object(release, "update_release_notes") as update, \
                patch.dict(release.os.environ, GH_REPO="demo/repo", FOLDERS="auto"):
            release.publish(Path(tmp))
            update.assert_not_called()

    def test_retire_only_managed_assets_and_preserve_multiline_notes(self):
        record = {"commit": "a" * 40, "tree": "tree", "digest": "sha256:123"}
        state = {"Archived": record, "Keep": record}
        body = release.MARKER + json.dumps(state) + " -->"
        data = {"body": body, "isDraft": False, "assets": [
            {"name": name + ".scripting", "state": "uploaded", "digest": record["digest"]}
            for name in ["Archived", "Keep", "Unmanaged"]
        ]}
        calls = []

        def command(*args):
            calls.append(args)
            if args[:2] == ("gh", "release") and args[2] == "list":
                return "latest"
            if args[:2] == ("gh", "api") and "releases/tags/latest" in args[2]:
                if "--jq" in args:
                    return "1"
                return (Path(tmp) / "release-patch.json").read_text(encoding="utf-8")
            if args[:2] == ("git", "log"):
                return "b" * 40 + "\0title\n\nbody one\nbody two\0"
            return "b" * 40

        with tempfile.TemporaryDirectory() as tmp, patch.object(release, "run", command), \
                patch.object(release, "datetime") as clock, \
                patch.object(release, "release", return_value=data), \
                patch.object(release, "projects", return_value={"Keep": "tree"}), \
                patch.dict(release.os.environ, GH_REPO="demo/repo", FOLDERS="auto"):
            instant = datetime(2026, 12, 24, 16, 45, tzinfo=timezone.utc)
            clock.now.side_effect = lambda tz: instant.astimezone(tz)
            release.publish(Path(tmp))
            notes = (Path(tmp) / "notes.md").read_text()
            payload = json.loads((Path(tmp) / "release-patch.json").read_text(encoding="utf-8"))
            self.assertEqual(payload["name"], "Latest · 2026-12-25 00:45")
            self.assertEqual(payload["body"], notes)
            self.assertTrue(notes.startswith("更新于 2026-12-25 00:45（北京时间）"))
            self.assertIn("body one\n  body two", notes)
            self.assertEqual(release.read_state(notes), {"Keep": record})
        deletes = [args for args in calls if "delete-asset" in args]
        self.assertEqual(deletes, [("gh", "release", "delete-asset", "latest",
                                    "Archived.scripting", "--yes")])
