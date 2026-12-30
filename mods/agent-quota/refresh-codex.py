"""Read subscription quotas from the local Codex App Server."""

import argparse
from contextlib import contextmanager
import json
import math
import os
from pathlib import Path
import selectors
import shutil
import signal
import stat
import subprocess
import sys
import time

if os.name == "posix":
    import fcntl


SUPPORTED = sys.platform in ("linux", "darwin") and sys.version_info >= (3, 11)
CACHE = "codex-quota.json"
PENDING = "codex-quota.json.pending"
LEGACY_FILES = (
    "codex-app-server.json",
    "codex-app-server.refresh",
    "codex-app-server.refresh.lock",
)
LEGACY_SCRATCH = "collector-tmp"
WINDOW_KINDS = {299: "five_hour", 300: "five_hour", 10079: "weekly", 10080: "weekly"}
WINDOW_ORDER = ("five_hour", "weekly")
READ_TIMEOUT = 24
MAX_SERVER_BYTES = 1024 * 1024


class QuotaArgumentParser(argparse.ArgumentParser):
    def error(self, message):
        self.exit(2, "Invalid Codex quota arguments. See --help.\n")


def finite_number(value):
    return type(value) in (int, float) and -2**53 < value < 2**53 and math.isfinite(value)


def quota_only(result, fetched):
    buckets = result.get("rateLimitsByLimitId")
    codex = buckets.get("codex") if isinstance(buckets, dict) else None
    legacy = result.get("rateLimits")
    if isinstance(legacy, dict) and legacy.get("limitId") not in (None, "codex"):
        legacy = None

    windows = {}
    for limits in (codex, legacy):
        if not isinstance(limits, dict):
            continue
        for slot in ("primary", "secondary"):
            window = limits.get(slot)
            if not isinstance(window, dict):
                continue
            duration = window.get("windowDurationMins")
            kind = WINDOW_KINDS.get(duration) if type(duration) is int else None
            used = window.get("usedPercent")
            reset = window.get("resetsAt")
            if not kind or kind in windows:
                continue
            if not (finite_number(used) and 0 <= used <= 100 and finite_number(reset) and reset > fetched):
                continue
            windows[kind] = {"kind": kind, "remaining_percent": 100 - used, "resets_at": reset}

    if windows:
        return {
            "fetched_at_unix": fetched,
            "windows": [windows[kind] for kind in WINDOW_ORDER if kind in windows],
        }
    return None


class AppServer:
    def __init__(self, process, deadline):
        self.process = process
        self.deadline = deadline
        self.selector = selectors.DefaultSelector()
        self.buffer = bytearray()
        self.received = 0

    def __enter__(self):
        self.selector.register(self.process.stdout, selectors.EVENT_READ)
        return self

    def __exit__(self, *_):
        self.selector.close()

    def send(self, method, params, request_id=None):
        message = {"method": method, "params": params}
        if request_id is not None:
            message["id"] = request_id
        self.process.stdin.write(json.dumps(message).encode("utf-8") + b"\n")

    def reply(self, request_id):
        while True:
            remaining = self.deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("Codex quota request timed out")
            newline = self.buffer.find(b"\n")
            if newline < 0:
                if not self.selector.select(remaining):
                    raise TimeoutError("Codex quota request timed out")
                chunk = os.read(self.process.stdout.fileno(), 8192)
                self.received += len(chunk)
                if not chunk or self.received > MAX_SERVER_BYTES:
                    raise ValueError("Invalid Codex response stream")
                self.buffer.extend(chunk)
                continue

            message = json.loads(self.buffer[:newline])
            del self.buffer[:newline + 1]
            if not isinstance(message, dict):
                raise ValueError("Invalid Codex response")
            if "method" in message or type(message.get("id")) is not int or message["id"] != request_id:
                continue
            if "error" in message or not isinstance(message.get("result"), dict):
                raise ValueError("Codex request failed")
            return message["result"]


def collect(deadline):
    # The app's inherited PATH is the only source of Codex executable selection.
    path = os.pathsep.join(entry for entry in os.get_exec_path() if os.path.isabs(entry))
    executable = shutil.which("codex", path=path)
    if executable is None:
        raise FileNotFoundError("Codex CLI is unavailable")

    process = subprocess.Popen(
        [executable, "app-server", "--listen", "stdio://"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        cwd=Path.home(),
        bufsize=0,
        start_new_session=True,
    )
    try:
        with AppServer(process, deadline) as server:
            server.send("initialize", {
                "clientInfo": {"name": "herdr_agent_quota", "title": "Herdr Agent Quota", "version": "1.0.0"},
            }, 1)
            server.reply(1)
            server.send("initialized", {})
            server.send("account/read", {"refreshToken": False}, 2)
            account = server.reply(2).get("account")
            if not isinstance(account, dict) or account.get("type") != "chatgpt":
                return None
            server.send("account/rateLimits/read", {}, 3)
            limits = server.reply(3)
            return quota_only(limits, int(time.time()))
    finally:
        process.stdin.close()
        process.stdout.close()
        try:
            process.wait(timeout=0.25)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait(timeout=1)


def remove_file(directory, name):
    try:
        os.unlink(name, dir_fd=directory)
    except FileNotFoundError:
        pass


def clean_obsolete(directory):
    for name in (*LEGACY_FILES, PENDING):
        remove_file(directory, name)
    try:
        info = os.stat(LEGACY_SCRATCH, dir_fd=directory, follow_symlinks=False)
    except FileNotFoundError:
        return
    if stat.S_ISDIR(info.st_mode):
        shutil.rmtree(LEGACY_SCRATCH, dir_fd=directory)
    else:
        remove_file(directory, LEGACY_SCRATCH)


@contextmanager
def locked_cache(cache_dir, deadline, migrate_only):
    if not migrate_only:
        cache_dir.mkdir(mode=0o700, parents=True, exist_ok=True)
    try:
        directory = os.open(cache_dir, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except FileNotFoundError:
        if migrate_only:
            yield None
            return
        raise
    try:
        if os.fstat(directory).st_uid != os.getuid():
            raise OSError("Unsafe quota cache directory")
        os.fchmod(directory, 0o700)
        lock = os.open(
            "refresh.lock",
            os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK,
            0o600,
            dir_fd=directory,
        )
        try:
            info = os.fstat(lock)
            if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_nlink != 1:
                raise OSError("Unsafe quota lock file")
            os.fchmod(lock, 0o600)
            while True:
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        raise TimeoutError("Codex quota cache lock timed out")
                    time.sleep(min(0.05, remaining))
            yield directory
        finally:
            os.close(lock)
    finally:
        os.close(directory)


def replace_cache(directory, snapshot):
    if snapshot is None:
        remove_file(directory, CACHE)
        return

    fd = os.open(PENDING, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as output:
            json.dump(snapshot, output, allow_nan=False)
        os.replace(PENDING, CACHE, src_dir_fd=directory, dst_dir_fd=directory)
    finally:
        remove_file(directory, PENDING)


def refresh(cache_dir, migrate_only):
    deadline = time.monotonic() + READ_TIMEOUT
    with locked_cache(cache_dir, deadline, migrate_only) as directory:
        if directory is None:
            return None
        clean_obsolete(directory)
        if migrate_only:
            return None
        if time.monotonic() >= deadline:
            raise TimeoutError("Codex quota refresh timed out")
        snapshot = collect(deadline)
        replace_cache(directory, snapshot)
        return snapshot


def main():
    parser = QuotaArgumentParser(allow_abbrev=False)
    parser.add_argument("cache_dir", type=Path)
    parser.add_argument("--force", action="store_true", help="request an immediate quota read")
    parser.add_argument("--migrate-only", action="store_true", help="remove cache files from older versions")
    options = parser.parse_args()
    if not SUPPORTED:
        parser.exit(1, "Codex quota refresh requires Python 3.11+ on Linux or macOS\n")

    os.umask(0o077)
    try:
        # The caller controls cadence. Every refresh here reads the active account.
        print(json.dumps(refresh(options.cache_dir, options.migrate_only), allow_nan=False))
    except (OSError, subprocess.SubprocessError, ValueError, RecursionError):
        # Raw app-server responses and local paths are private.
        parser.exit(1, "Codex quota refresh failed\n")


if __name__ == "__main__":
    main()
