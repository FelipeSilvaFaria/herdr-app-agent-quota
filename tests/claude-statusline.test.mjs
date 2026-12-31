import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const source = resolve(process.env.AGENT_QUOTA_INSTALL_PATH
  ?? fileURLToPath(new URL("../mods/agent-quota", import.meta.url)), "claude-statusline.cjs");

function exportStatusLine(script, report) {
  return new Promise((resolve, reject) => {
    const processHandle = spawn(process.execPath, [script]);
    let stdout = "";
    let stderr = "";
    processHandle.stdout.setEncoding("utf8").on("data", chunk => { stdout += chunk; });
    processHandle.stderr.setEncoding("utf8").on("data", chunk => { stderr += chunk; });
    processHandle.on("error", reject);
    processHandle.on("close", code => resolve({ code, stdout: stdout.trim(), stderr: stderr.trim() }));
    processHandle.stdin.end(JSON.stringify(report));
  });
}

test("status line writes only current Claude subscription windows to the local snapshot", async t => {
  const home = await mkdtemp(join(tmpdir(), "herdr claude fixture "));
  t.after(() => rm(home, { recursive: true, force: true }));
  const mod = join(home, "mods", "agent-quota");
  const data = join(home, "data", "agent-quota-claude");
  const cache = join(data, "claude-quota.json");
  const script = join(mod, "claude-statusline.cjs");
  await mkdir(mod, { recursive: true });
  await copyFile(source, script);
  const now = Math.floor(Date.now() / 1000);

  const report = {
    session_id: "private-session",
    transcript_path: "/private/transcript.jsonl",
    rate_limits: {
      five_hour: { used_percentage: 27.5, resets_at: now + 3600 },
      seven_day: { used_percentage: 14, resets_at: now + 86400 },
      spend_limit: { used_usd: 2 },
    },
  };
  assert.deepEqual(await exportStatusLine(script, report), { code: 0, stdout: "5h: 72% left | 7d: 86% left", stderr: "" });
  const raw = await readFile(cache, "utf8");
  const snapshot = JSON.parse(raw);
  assert.ok(snapshot.fetched_at_unix >= now);
  assert.deepEqual(snapshot.windows, [
    { kind: "five_hour", remaining_percent: 72.5, resets_at: now + 3600 },
    { kind: "weekly", remaining_percent: 86, resets_at: now + 86400 },
  ]);
  assert.deepEqual(Object.keys(snapshot).sort(), ["fetched_at_unix", "windows"]);
  if (process.platform !== "win32") {
    assert.equal((await stat(cache)).mode & 0o777, 0o600);
    assert.equal((await stat(data)).mode & 0o777, 0o700);
  }

  const missing = { rate_limits: { five_hour: { used_percentage: "27", resets_at: now + 3600 },
    seven_day: { used_percentage: 14, resets_at: now - 1 }, spend_limit: { used_percentage: 10 } } };
  assert.deepEqual(await exportStatusLine(script, missing), { code: 0, stdout: "", stderr: "" });
  assert.equal(await readFile(cache, "utf8"), raw);

  const partial = { rate_limits: { seven_day: { used_percentage: 100, resets_at: now + 86400 } } };
  assert.deepEqual(await exportStatusLine(script, partial), { code: 0, stdout: "7d: 0% left", stderr: "" });
  assert.deepEqual(JSON.parse(await readFile(cache, "utf8")).windows,
    [{ kind: "weekly", remaining_percent: 0, resets_at: now + 86400 }]);
  assert.deepEqual(await readdir(data), ["claude-quota.json"]);
});
