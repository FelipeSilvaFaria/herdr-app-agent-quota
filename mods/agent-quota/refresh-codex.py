"""Collect Codex quotas with temporary, private collector state."""

import argparse
import fcntl
import json
import math
import os
from pathlib import Path
import shutil
import stat
import subprocess
import time


REPORT = "codex-app-server.json"
LEGACY_FILES = (REPORT, "codex-app-server.refresh", "codex-app-server.refresh.lock")


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def finite_number(value):
    return type(value) in (int, float) and math.isfinite(value)


def quota_only(report):
    fetched = report["fetched_at_unix"]
    if not finite_number(fetched):
        raise ValueError("Invalid quota timestamp")

    windows = []
    for window in report["windows"]:
        if not isinstance(window, dict) or window.get("kind") not in ("five_hour", "weekly"):
            continue
        if not all(finite_number(window.get(key)) for key in ("remaining_percent", "resets_at")):
            continue
        windows.append({key: window[key] for key in ("kind", "remaining_percent", "resets_at")})
    return {"fetched_at_unix": fetched, "windows": windows}


def collect(collector, scratch, force, timeout):
    env = dict(os.environ, HERDR_BIN_PATH="/usr/bin/false", HERDR_PLUGIN_STATE_DIR=str(scratch))
    env.pop("HERDR_SOCKET_PATH", None)
    args = [collector, "refresh", "--provider", "codex", "--json"]
    if force:
        args.append("--force")
    result = subprocess.run(args, env=env, capture_output=True, check=True, timeout=timeout)
    outcome = next((entry for entry in json.loads(result.stdout) if entry["provider"] == "codex"), {})
    if not outcome.get("available"):
        return None
    return quota_only(read_json(scratch / REPORT))


def refresh(cache_dir, collector, force):
    started = time.time_ns()
    deadline = time.monotonic() + 24
    os.umask(0o077)
    cache_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = cache_dir.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
        raise OSError("Unsafe quota cache directory")
    cache_dir.chmod(0o700)

    lock = os.open(cache_dir / "refresh.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    with os.fdopen(lock, "r+b") as lease:
        info = os.fstat(lease.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_nlink != 1:
            raise OSError("Unsafe quota lock file")
        os.fchmod(lease.fileno(), 0o600)
        fcntl.flock(lease, fcntl.LOCK_EX)

        for name in LEGACY_FILES:
            (cache_dir / name).unlink(missing_ok=True)

        # Recover private scratch state if a previous refresh was interrupted.
        scratch = cache_dir / "collector-tmp"
        if scratch.is_symlink():
            scratch.unlink()
        elif scratch.exists():
            shutil.rmtree(scratch)

        cache = cache_dir / "codex-quota.json"
        if cache.is_symlink():
            cache.unlink()
        # A concurrent panel may have completed a fresh read while we waited.
        if cache.is_file() and cache.stat().st_mtime_ns > started:
            return quota_only(read_json(cache))

        timeout = deadline - time.monotonic()
        if timeout <= 0:
            raise TimeoutError("Quota refresh deadline expired")
        scratch.mkdir(mode=0o700)
        try:
            snapshot = collect(collector, scratch, force, timeout)
            if snapshot is None:
                cache.unlink(missing_ok=True)
            else:
                pending = scratch / "codex-quota.json"
                fd = os.open(pending, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, "w", encoding="utf-8") as output:
                    json.dump(snapshot, output, allow_nan=False)
                pending.replace(cache)
            return snapshot
        finally:
            shutil.rmtree(scratch)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("cache_dir", type=Path)
    parser.add_argument("collector")
    parser.add_argument("--force", action="store_true")
    options = parser.parse_args()
    try:
        print(json.dumps(refresh(options.cache_dir, options.collector, options.force), allow_nan=False))
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError, OverflowError):
        # Collector output and parse errors can include private paths or report data.
        raise SystemExit("Codex quota refresh failed") from None
