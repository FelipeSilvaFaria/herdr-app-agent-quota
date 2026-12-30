from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import runpy
import stat
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch


HELPER = Path(__file__).resolve().parents[1] / "mods" / "agent-quota" / "refresh-codex.py"
CODEX = runpy.run_path(str(HELPER))

FAKE_CODEX = """#!/usr/bin/env python3
import json
import os
from pathlib import Path
import sys
import time

assert sys.argv[1:] == ["app-server", "--listen", "stdio://"]
assert Path.cwd() == Path.home().resolve()
mode = os.environ["QUOTA_FIXTURE_MODE"]
calls = Path(os.environ["QUOTA_FIXTURE_CALLS"])
methods = []

for line in sys.stdin:
    request = json.loads(line)
    method = request["method"]
    methods.append(method)
    calls.write_text(json.dumps(methods), encoding="utf-8")
    if method == "initialize":
        if mode == "oversized":
            sys.stdout.write("x" * (1024 * 1024 + 1))
            sys.stdout.flush()
            break
        if mode == "slow":
            time.sleep(30)
        elif mode == "overlapping":
            time.sleep(0.1)
        # A server request can have the same ID as the client's request.
        print(json.dumps({"id": request["id"], "method": "fixture/request"}), flush=True)
        result = {"userAgent": "fixture/private"}
    elif method == "initialized":
        assert "id" not in request
        continue
    elif method == "account/read":
        assert request["params"] == {"refreshToken": False}
        account = {"type": "chatgpt", "email": "fixture-private@example.invalid", "planType": "pro"}
        if mode == "api":
            account = {"type": "apiKey"}
        elif mode == "unsigned":
            account = None
        elif mode == "error":
            print("fixture-private stderr", file=sys.stderr, flush=True)
            response = {"id": request["id"], "error": {"message": "fixture-private response"}}
            print(json.dumps(response), flush=True)
            continue
        result = {"account": account, "requiresOpenaiAuth": True}
    elif method == "account/rateLimits/read":
        assert methods == ["initialize", "initialized", "account/read", "account/rateLimits/read"]
        reset = int(time.time()) + 3600
        result = {
            "rateLimits": {"primary": {"windowDurationMins": 10080, "usedPercent": 10, "resetsAt": reset}},
            "rateLimitsByLimitId": {
                "codex": {
                    "primary": {"windowDurationMins": 10080, "usedPercent": 100, "resetsAt": reset},
                    "secondary": {"windowDurationMins": 300, "usedPercent": 26.5, "resetsAt": reset},
                    "credits": {"balance": "fixture-private-credit"},
                },
                "another-model": {"primary": {"windowDurationMins": 300, "usedPercent": 88, "resetsAt": reset}},
            },
        }
    else:
        raise AssertionError("Unexpected method")
    print(json.dumps({"id": request["id"], "result": result}), flush=True)
"""


class QuotaProjectionTests(unittest.TestCase):
    def test_uses_explicit_duration_and_current_valid_windows(self):
        result = {
            "rateLimits": {
                "primary": {"windowDurationMins": 10079, "usedPercent": 25, "resetsAt": 10},
                "secondary": {"windowDurationMins": 299, "usedPercent": 0, "resetsAt": 11},
            },
        }
        self.assertEqual(CODEX["quota_only"](result, 10), {
            "fetched_at_unix": 10,
            "windows": [{"kind": "five_hour", "remaining_percent": 100, "resets_at": 11}],
        })

    def test_does_not_fill_codex_windows_from_other_buckets(self):
        other = {"limitId": "other", "primary": {"windowDurationMins": 300, "usedPercent": 10, "resetsAt": 20}}
        result = {"rateLimits": other, "rateLimitsByLimitId": {"other": other}}
        self.assertIsNone(CODEX["quota_only"](result, 10))

    def test_rejects_incomplete_or_invalid_windows(self):
        examples = (
            {"windowDurationMins": 300, "usedPercent": True, "resetsAt": 20},
            {"windowDurationMins": 300, "usedPercent": 10, "resetsAt": float("inf")},
            {"windowDurationMins": 300, "usedPercent": 101, "resetsAt": 20},
            {"windowDurationMins": 10080, "usedPercent": 10},
            {"windowDurationMins": 43200, "usedPercent": 10, "resetsAt": 20},
        )
        for window in examples:
            with self.subTest(window=window):
                self.assertIsNone(CODEX["quota_only"]({"rateLimits": {"primary": window}}, 10))


@unittest.skipUnless(CODEX["SUPPORTED"], "Codex integration runs on Linux and macOS with Python 3.11+")
class CodexHelperTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.cache = self.root / "private-cache"
        self.calls = self.root / "rpc-calls.json"
        cli = self.root / "codex"
        cli.write_text(FAKE_CODEX, encoding="utf-8")
        cli.chmod(0o700)
        self.env = dict(
            os.environ,
            PATH=os.pathsep.join((str(self.root), str(Path(sys.executable).parent), os.defpath)),
            QUOTA_FIXTURE_MODE="subscription",
            QUOTA_FIXTURE_CALLS=str(self.calls),
        )

    def run_helper(self, *args, cache=None, mode="subscription"):
        return subprocess.run(
            [sys.executable, "-IB", str(HELPER), str(cache or self.cache), *args],
            cwd=self.root,
            env=dict(self.env, QUOTA_FIXTURE_MODE=mode),
            capture_output=True,
            text=True,
            timeout=5,
        )

    def create_legacy_state(self):
        self.cache.mkdir()
        for name in CODEX["LEGACY_FILES"]:
            (self.cache / name).write_text("synthetic legacy data", encoding="utf-8")
        scratch = self.cache / CODEX["LEGACY_SCRATCH"]
        scratch.mkdir()
        (scratch / "sample").write_text("synthetic scratch data", encoding="utf-8")

    def test_collects_only_subscription_quota_and_sets_private_modes(self):
        self.create_legacy_state()
        result = self.run_helper("--force")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, "")
        snapshot = json.loads(result.stdout)
        self.assertEqual(snapshot.keys(), {"fetched_at_unix", "windows"})
        five_hour, weekly = snapshot["windows"]
        self.assertEqual(five_hour.keys(), {"kind", "remaining_percent", "resets_at"})
        self.assertEqual(weekly.keys(), five_hour.keys())
        self.assertEqual((five_hour["kind"], five_hour["remaining_percent"]), ("five_hour", 73.5))
        self.assertEqual((weekly["kind"], weekly["remaining_percent"]), ("weekly", 0))
        self.assertEqual(json.loads(self.calls.read_text(encoding="utf-8")), [
            "initialize", "initialized", "account/read", "account/rateLimits/read",
        ])
        self.assertEqual({file.name for file in self.cache.iterdir()}, {"codex-quota.json", "refresh.lock"})
        self.assertEqual(stat.S_IMODE(self.cache.stat().st_mode), 0o700)
        for file in self.cache.iterdir():
            self.assertEqual(stat.S_IMODE(file.stat().st_mode), 0o600)
        self.assertEqual(json.loads((self.cache / "codex-quota.json").read_text(encoding="utf-8")), snapshot)

    def test_migration_removes_only_old_codex_state_without_polling(self):
        self.create_legacy_state()
        other = self.cache / "other-provider.json"
        other.write_text("untouched", encoding="utf-8")
        for _ in range(2):
            result = self.run_helper("--migrate-only")
            self.assertEqual((result.returncode, result.stdout, result.stderr), (0, "null\n", ""))
        self.assertFalse(self.calls.exists())
        self.assertEqual({file.name for file in self.cache.iterdir()}, {other.name, "refresh.lock"})
        self.assertEqual(other.read_text(encoding="utf-8"), "untouched")

    def test_migration_does_not_follow_old_scratch_symlink(self):
        self.cache.mkdir()
        target = self.root / "other"
        target.mkdir()
        record = target / "preserved"
        record.touch()
        (self.cache / CODEX["LEGACY_SCRATCH"]).symlink_to(target, target_is_directory=True)
        result = self.run_helper("--migrate-only")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(record.is_file())
        self.assertEqual({file.name for file in self.cache.iterdir()}, {"refresh.lock"})

    def test_other_auth_modes_publish_null_and_drop_the_old_snapshot(self):
        for mode in ("api", "unsigned"):
            with self.subTest(mode=mode):
                self.assertEqual(self.run_helper().returncode, 0)
                result = self.run_helper(mode=mode)
                self.assertEqual((result.returncode, result.stdout, result.stderr), (0, "null\n", ""))
                self.assertFalse((self.cache / "codex-quota.json").exists())
                self.assertEqual(json.loads(self.calls.read_text(encoding="utf-8")), [
                    "initialize", "initialized", "account/read",
                ])

    def test_controlled_stderr_for_errors_and_oversized_replies(self):
        for mode in ("error", "oversized"):
            with self.subTest(mode=mode):
                result = self.run_helper(mode=mode)
                self.assertEqual((result.returncode, result.stdout, result.stderr), (
                    1, "", "Codex quota refresh failed\n",
                ))
        self.assertEqual({file.name for file in self.cache.iterdir()}, {"refresh.lock"})

    def test_slow_server_is_stopped_within_the_deadline_and_cleanup_budget(self):
        with patch.dict(os.environ, dict(self.env, QUOTA_FIXTURE_MODE="slow")):
            started = time.monotonic()
            with self.assertRaises(TimeoutError):
                CODEX["collect"](started + 0.5)
            self.assertLess(time.monotonic() - started, 3)

    def test_concurrent_refreshes_publish_complete_snapshots(self):
        with ThreadPoolExecutor(max_workers=2) as workers:
            pending = [workers.submit(self.run_helper, mode="overlapping") for _ in range(2)]
            results = [job.result() for job in pending]
        for result in results:
            self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual({file.name for file in self.cache.iterdir()}, {"codex-quota.json", "refresh.lock"})
        snapshot = json.loads((self.cache / "codex-quota.json").read_text(encoding="utf-8"))
        self.assertIn(snapshot, [json.loads(result.stdout) for result in results])

    def test_held_cache_lock_has_a_deadline(self):
        self.cache.mkdir()
        with CODEX["locked_cache"](self.cache, time.monotonic() + 1, migrate_only=False):
            started = time.monotonic()
            with self.assertRaises(TimeoutError):
                with CODEX["locked_cache"](self.cache, started + 0.05, migrate_only=False):
                    self.fail("Second refresh entered the locked cache")
            self.assertLess(time.monotonic() - started, 1)

    def test_executable_selection_uses_absolute_path_entries(self):
        self.env["PATH"] = "."
        result = self.run_helper()
        self.assertEqual((result.returncode, result.stdout, result.stderr), (
            1, "", "Codex quota refresh failed\n",
        ))
        self.assertFalse(self.calls.exists())

    def test_command_line_rejects_an_extra_executable_argument(self):
        result = self.run_helper(str(self.root / "extra-command"))
        self.assertEqual((result.returncode, result.stdout, result.stderr), (
            2, "", "Invalid Codex quota arguments. See --help.\n",
        ))
        self.assertFalse(self.calls.exists())


@unittest.skipIf(CODEX["SUPPORTED"], "unsupported-platform behavior")
class UnsupportedPlatformTests(unittest.TestCase):
    def test_returns_controlled_error(self):
        with tempfile.TemporaryDirectory() as directory:
            cache = Path(directory) / "never-created"
            result = subprocess.run(
                [sys.executable, "-IB", str(HELPER), str(cache), "--migrate-only"],
                capture_output=True,
                text=True,
                timeout=5,
            )
            self.assertEqual((result.returncode, result.stdout, result.stderr), (
                1, "", "Codex quota refresh requires Python 3.11+ on Linux or macOS\n",
            ))
            self.assertFalse(cache.exists())


if __name__ == "__main__":
    unittest.main()
