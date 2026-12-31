const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const stateDirectory = path.resolve(__dirname, "../../data/agent-quota-claude");
const windows = [["five_hour", "five_hour", "5h"], ["seven_day", "weekly", "7d"]];

async function main() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 1024 * 1024) return;
    chunks.push(chunk);
  }
  const report = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const now = Math.floor(Date.now() / 1000);
  const limits = [];
  const display = [];
  for (const [field, kind, label] of windows) {
    const window = report?.rate_limits?.[field];
    const used = window?.used_percentage;
    const reset = window?.resets_at;
    if (!Number.isFinite(used) || used < 0 || used > 100 || !Number.isSafeInteger(reset) || reset <= now) continue;
    const remaining = 100 - used;
    limits.push({ kind, remaining_percent: remaining, resets_at: reset });
    display.push(`${label}: ${Math.floor(remaining)}% left`);
  }
  if (!limits.length) return;

  await fs.mkdir(stateDirectory, { recursive: true, mode: 0o700 });
  const temp = path.join(stateDirectory, `.${randomUUID()}.tmp`);
  await fs.writeFile(temp, JSON.stringify({ fetched_at_unix: now, windows: limits }), { mode: 0o600, flag: "wx" });
  try {
    await fs.rename(temp, path.join(stateDirectory, "claude-quota.json"));
  } finally {
    await fs.rm(temp, { force: true });
  }
  console.log(display.join(" | "));
}

main().catch(() => {
  // Claude's status line input can contain private paths. Keep diagnostics generic.
  console.error("Agent Quota could not read or save the Claude Code rate limits.");
  process.exitCode = 1;
});
