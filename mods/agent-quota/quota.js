import { appHome, exec, home, readTextFile } from "herdr";

const refreshInterval = 120;
const maxCodexAge = 15 * 60;
const periods = [["five_hour", "5h"], ["weekly", "7d"]];

export function quotaProvider(agent) {
  if (agent.address.includes("/")) return null;
  const name = (agent.app ?? agent.program?.key)?.toLowerCase();
  if (name === "codex") return "codex";
  if (["agy", "antigravity", "antigravity-cli"].includes(name)) return "agy";
  return null;
}

async function readJson(path) {
  try { return JSON.parse(await readTextFile(path)); }
  catch { return null; }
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
  if (provider === "codex" && (!Number.isFinite(snapshot.fetched_at_unix) || now - snapshot.fetched_at_unix > maxCodexAge)) return [];

  return periods.flatMap(([kind, label]) => {
    const window = snapshot.windows.find(candidate => candidate?.kind === kind);
    if (!Number.isFinite(window?.remaining_percent) || !Number.isFinite(window.resets_at) || window.resets_at <= now) return [];
    return [{ label, remaining: Math.max(0, Math.min(100, window.remaining_percent)), eta: formatEta(window.resets_at - now) }];
  });
}

export class QuotaStore {
  constructor(options) {
    this.collectorPath = options.collectorPath;
    this.pluginStateDir = options.pluginStateDir ?? `${home()}/.local/state/herdr/plugins/herdr-agent-quota`;
    this.codexStateDir = `${appHome()}/data/agent-quota`;
    this.lastCodexRefresh = -Infinity;
    this.snapshots = {};
  }

  async refresh(providers, now, force) {
    await Promise.all([
      providers.has("codex") && (force || now - this.lastCodexRefresh >= refreshInterval) && this.refreshCodex(now, force),
      providers.has("agy") && this.refreshAgy(),
    ]);
  }

  async findCollector() {
    if (this.collectorPath) return this.collectorPath;
    const registry = await readJson(`${home()}/.config/herdr/plugins.json`);
    const plugin = Array.isArray(registry) && registry.find(entry => entry?.plugin_id === "herdr-agent-quota");
    const root = plugin?.plugin_root;
    return typeof root === "string" && root.startsWith("/") ? `${root}/target/release/herdr-agent-quota` : "herdr-agent-quota";
  }

  async refreshCodex(now, force) {
    this.lastCodexRefresh = now;
    const collector = await this.findCollector();
    const args = ["-u", "HERDR_SOCKET_PATH", "HERDR_BIN_PATH=/usr/bin/false",
      `HERDR_PLUGIN_STATE_DIR=${this.codexStateDir}`, collector, "refresh", "--provider", "codex", "--json"];
    if (force) args.push("--force");

    try {
      const result = await exec("env", args, { timeout: 30000 });
      if (result.code !== 0) return;
      const outcome = JSON.parse(result.stdout).find(entry => entry?.provider === "codex");
      this.snapshots.codex = outcome?.available ? await readJson(`${this.codexStateDir}/codex-app-server.json`) : null;
    } catch {
      // A recent valid snapshot stays visible through a transient error.
    }
  }

  async refreshAgy() {
    const [observation, cached] = await Promise.all([
      readJson(`${this.pluginStateDir}/agy-statusline.observation.json`),
      readJson(`${this.pluginStateDir}/agy-statusline.json`),
    ]);
    this.snapshots.agy = [observation?.snapshot, cached]
      .filter(snapshot => Number.isFinite(snapshot?.fetched_at_unix) && snapshot.windows?.length)
      .sort((a, b) => b.fetched_at_unix - a.fetched_at_unix)[0];
  }
}
