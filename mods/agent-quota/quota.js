import { appHome, exec, home, readTextFile, window } from "herdr";
import { agyQuotaWindows, mergeAgyUsage } from "./agy-quota.js";

const refreshInterval = 120;
const maxSnapshotAge = 15 * 60;
const periods = [["five_hour", "5h"], ["weekly", "7d"]];

export function quotaProvider(agent) {
  if (agent.address.includes("/")) return null;
  const name = (agent.app ?? agent.program?.key)?.toLowerCase();
  if (name === "codex") return "codex";
  if (name === "claude-code" || name === "claude") return "claude";
  if (["agy", "antigravity", "antigravity-cli"].includes(name)) return "agy";
  return null;
}

export function formatEta(seconds) {
  if (seconds < 60) return "<1m";
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}d${hours % 24}h`;
  if (hours) return `${hours}h${String(minutes % 60).padStart(2, "0")}m`;
  return `${minutes}m`;
}

export function quotaWindows(snapshot, provider, now) {
  if (!Array.isArray(snapshot?.windows)) return [];
  if (provider !== "agy" && (!Number.isFinite(snapshot.fetched_at_unix) ||
      snapshot.fetched_at_unix > now || now - snapshot.fetched_at_unix > maxSnapshotAge)) return [];

  return periods.flatMap(([kind, label]) => {
    const window = snapshot.windows.find(candidate => candidate?.kind === kind);
    if (!Number.isFinite(window?.remaining_percent) || !Number.isFinite(window.resets_at) || window.resets_at <= now) return [];
    return [{ label, remaining: Math.max(0, Math.min(100, window.remaining_percent)), eta: formatEta(window.resets_at - now) }];
  });
}

export class QuotaStore {
  constructor() {
    const root = appHome();
    this.windows = window()?.platform === "windows";
    this.canCollect = this.windows || (root.startsWith("/") && !root.startsWith("//") && home().startsWith("/"));
    this.cwd = root;
    this.windowsScript = `${root}/mods/agent-quota/refresh-windows.ps1`;
    this.codexStateDir = `${root}/data/agent-quota`;
    this.codexRefreshScript = `${root}/mods/agent-quota/refresh-codex.py`;
    this.claudeSnapshot = `${root}/data/agent-quota-claude/claude-quota.json`;
    this.lastRefresh = { codex: -Infinity, agy: -Infinity };
    this.snapshots = {};
  }

  async migrate() {
    if (!this.canCollect || this.windows) return;
    try {
      await this.runCodex(["--migrate-only"]);
    } catch {
      // The quota command also migrates old state when Python is available.
    }
  }

  async refresh(providers, now, force) {
    if (!this.canCollect) return;
    await Promise.all([
      providers.has("codex") && (force || now - this.lastRefresh.codex >= refreshInterval) && this.refreshCodex(now, force),
      providers.has("claude") && this.refreshClaude(),
      providers.has("agy") && (force || now - this.lastRefresh.agy >= refreshInterval) && this.refreshAgy(now),
    ]);
  }

  windowsFor(agent, now) {
    const provider = this.canCollect ? quotaProvider(agent) : null;
    const snapshot = this.snapshots[provider];
    return quotaWindows(provider === "agy" ? agyQuotaWindows(snapshot, now, agent.model) : snapshot, provider, now);
  }

  runCodex(flags) {
    if (this.windows) return this.runWindows("codex", 30000);
    return exec("python3", ["-I", this.codexRefreshScript, this.codexStateDir, ...flags], { cwd: this.cwd, timeout: 30000 });
  }

  runWindows(provider, timeout) {
    return exec("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", this.windowsScript, provider], {
      cwd: this.cwd,
      timeout,
    });
  }

  async refreshCodex(now, force) {
    this.lastRefresh.codex = now;
    try {
      const result = await this.runCodex(force ? ["--force"] : []);
      this.snapshots.codex = result.code === 0 ? JSON.parse(result.stdout) : null;
    } catch {
      this.snapshots.codex = null;
    }
  }

  async refreshClaude() {
    try {
      const snapshot = await readTextFile(this.claudeSnapshot);
      this.snapshots.claude = snapshot ? JSON.parse(snapshot) : null;
    } catch {
      this.snapshots.claude = null;
    }
  }

  async refreshAgy(now) {
    this.lastRefresh.agy = now;
    try {
      const result = this.windows
        ? await this.runWindows("agy", 15000)
        : await exec("agy", ["usage", "--json"], { cwd: this.cwd, timeout: 15000 });
      this.snapshots.agy = result.code === 0 ? mergeAgyUsage(this.snapshots.agy, JSON.parse(result.stdout), now) : null;
    } catch {
      this.snapshots.agy = null;
    }
  }
}
