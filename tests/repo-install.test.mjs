import assert from "node:assert/strict";
import { lstat, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createContext, SourceTextModule, SyntheticModule } from "node:vm";

const modPath = resolve(process.env.AGENT_QUOTA_INSTALL_PATH
  ?? fileURLToPath(new URL("../mods/agent-quota", import.meta.url)));
const posixAppHome = "/tmp/herdr app home";

// Record text and exercise conditional rendering without starting the native UI.
function element() {
  const content = [];
  const node = new Proxy({ content }, {
    get(target, prop) {
      if (prop === "content") return target.content;
      if (prop === "child") return child => { content.push(child); return node; };
      if (prop === "children") return children => { content.push(...children); return node; };
      if (prop === "when") return (condition, change) => condition ? change(node) : node;
      return () => node;
    },
  });
  return node;
}

function textOf(node) {
  if (typeof node === "string") return node;
  return node.content.map(textOf).join(" ");
}

async function loadMod({
  appHome = posixAppHome,
  home = "/tmp/user",
  checking = false,
  agents = [],
  props = {},
  reports = {},
  platform = "linux",
  claudeSnapshot = null,
} = {}) {
  const processes = [];
  const reads = [];
  const timers = [];
  const tasks = [];
  const runtime = {
    agents: () => agents,
    appHome: () => appHome,
    checking: () => checking,
    exec: async (command, args, options) => {
      processes.push({ command, args: Array.from(args), timeout: options.timeout });
      const provider = command === "powershell.exe" ? args.at(-1) : command;
      return { code: 0, stdout: JSON.stringify(reports[provider] ?? {}) };
    },
    home: () => home,
    readTextFile: async path => { reads.push(path); return claudeSnapshot; },
    run: () => {},
    settings: () => ({ dark: true, zoom: 1 }),
    theme: () => ({}),
    window: () => ({ visible: true, platform }),
  };
  const cx = {
    notify: () => {},
    spawn: task => tasks.push(task(cx)),
    timer: {
      after: (...args) => timers.push(args),
      every: (...args) => timers.push(args),
    },
  };
  const context = createContext();
  const modules = new Map();
  for (const [name, values] of Object.entries({
    "gpui-kit": { View: class {}, div: element },
    "gpui-base": { h_flex: element, v_flex: element },
    herdr: runtime,
  })) {
    modules.set(name, new SyntheticModule(Object.keys(values), function () {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, { context }));
  }
  async function loadFile(name) {
    if (!modules.has(name)) {
      const source = await readFile(join(modPath, name), "utf8");
      modules.set(name, new SourceTextModule(source, { context, identifier: name }));
    }
    return modules.get(name);
  }

  const entry = await loadFile("main.js");
  await entry.link(specifier => {
    if (modules.has(specifier)) return modules.get(specifier);
    assert.match(specifier, /^\.\/[^/\\]+\.js$/, "Mod imports use a packaged JS file or a Herdr module");
    return loadFile(specifier.slice(2));
  });
  await entry.evaluate();
  const view = new entry.namespace.default();
  view.init(props, cx);
  return {
    text: () => textOf(view.render()),
    refresh: async () => {
      await view.refresh(cx, true);
      await Promise.all(tasks);
    },
    processes,
    reads,
    timers,
  };
}

const localCodex = { address: "codex-pane", pane: "codex-pane", app: "codex", tab_name: "Codex", status: "working" };
const localAgy = { address: "agy-pane", pane: "agy-pane", app: "agy", tab_name: "Antigravity", status: "idle" };

test("copied package exposes the Agent quota palette panel", async () => {
  for (const filename of ["mod.json", "main.js", "quota.js", "agy-quota.js", "refresh-codex.py", "refresh-windows.ps1", "claude-statusline.cjs"]) {
    assert.ok((await lstat(join(modPath, filename))).isFile(), `${filename} must be a regular file`);
  }
  const manifest = JSON.parse(await readFile(join(modPath, "mod.json"), "utf8"));
  assert.equal(manifest.place, "none");
  assert.ok(manifest.palette.some(item =>
    item.title === "Agent quota" && item.command === "mod.open" && item.args.name === "agent-quota"));
});

test("checker mode renders without scheduling refreshes or accessing quota data", async () => {
  const mod = await loadMod({ checking: true });
  assert.match(mod.text(), /Agent quota .*Agents appear here/);
  assert.deepEqual(mod.timers, []);
  assert.deepEqual(mod.processes, []);
  assert.deepEqual(mod.reads, []);
});

test("manual refresh uses trusted paths and commands even with old pane properties", async () => {
  const now = Math.floor(Date.now() / 1000);
  const geminiWeek = {
    id: "gemini-weekly",
    window: "weekly",
    remaining_fraction: 0.64,
    reset_time: new Date((now + 3600) * 1000).toISOString(),
  };
  const mod = await loadMod({
    agents: [localCodex, localAgy],
    props: { collectorPath: "/other/collector", pluginStateDir: "/other/state" },
    reports: {
      python3: {
        fetched_at_unix: now,
        windows: [{ kind: "five_hour", remaining_percent: 42, resets_at: now + 3600 }],
      },
      agy: {
        status: "SUCCESS",
        command: { name: "usage", data: { groups: [{ name: "Gemini Models", buckets: [geminiWeek] }] } },
      },
    },
  });
  await mod.refresh();
  assert.deepEqual(mod.processes.slice().sort((a, b) => a.command.localeCompare(b.command)), [
    { command: "agy", args: ["usage", "--json"], timeout: 15000 },
    {
      command: "python3",
      args: ["-I", `${posixAppHome}/mods/agent-quota/refresh-codex.py`, `${posixAppHome}/data/agent-quota`, "--force"],
      timeout: 30000,
    },
  ]);
  assert.deepEqual(mod.reads, []);
  assert.match(mod.text(), /Codex Working.*5h 42%.*Antigravity Idle.*7d 64%/);
});

test("Windows refresh runs the bundled collector for both local providers", async () => {
  const now = Math.floor(Date.now() / 1000);
  const appHome = "C:\\Users\\Test User\\Herdr App";
  const remoteCodex = { ...localCodex, address: "remote/codex-pane", tab_name: "Remote Codex" };
  const mod = await loadMod({
    appHome,
    home: "C:\\Users\\Test User",
    platform: "windows",
    agents: [localCodex, localAgy, remoteCodex],
    reports: {
      codex: { fetched_at_unix: now, windows: [{ kind: "five_hour", remaining_percent: 42, resets_at: now + 3600 }] },
      agy: { status: "SUCCESS", command: { name: "usage", data: { groups: [{ buckets: [{
        id: "gemini-weekly", remaining_fraction: 0.64, reset_time: new Date((now + 3600) * 1000).toISOString(),
      }] }] } } },
    },
  });
  await mod.refresh();
  const args = ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", `${appHome}/mods/agent-quota/refresh-windows.ps1`];
  assert.deepEqual(mod.processes, [
    { command: "powershell.exe", args: [...args, "codex"], timeout: 30000 },
    { command: "powershell.exe", args: [...args, "agy"], timeout: 15000 },
  ]);
  assert.match(mod.text(), /Codex Working.*5h 42%.*Remote Codex Working\s+codex\s+Antigravity Idle.*7d 64%/);
});

test("Claude Code uses the local status line snapshot on every supported platform", async () => {
  const now = Math.floor(Date.now() / 1000);
  const localClaude = { address: "claude-pane", pane: "claude-pane", app: "claude-code", tab_name: "Claude local", status: "working" };
  const cliClaude = { ...localClaude, address: "claude-cli", app: null, program: { key: "claude", name: "Claude Code" }, tab_name: "Claude CLI" };
  const remoteClaude = { ...localClaude, address: "remote/claude-pane", tab_name: "Claude remote" };
  const windows = [
    { kind: "five_hour", remaining_percent: 72, resets_at: now + 3600 },
    { kind: "weekly", remaining_percent: 86, resets_at: now + 86400 },
  ];
  for (const platform of ["windows", "linux", "macos"]) {
    const appHome = platform === "windows" ? "C:\\Users\\Test User\\Herdr App" : posixAppHome;
    const fresh = await loadMod({ platform, appHome, agents: [localClaude, cliClaude, remoteClaude],
      claudeSnapshot: JSON.stringify({ fetched_at_unix: now, windows }) });
    await fresh.refresh();
    assert.deepEqual(fresh.processes, []);
    assert.deepEqual(fresh.reads, [`${appHome}/data/agent-quota-claude/claude-quota.json`]);
    assert.equal((fresh.text().match(/5h 72%/g) ?? []).length, 2);
    assert.equal((fresh.text().match(/7d 86%/g) ?? []).length, 2);
  }
  for (const claudeSnapshot of [null, "invalid", JSON.stringify({ fetched_at_unix: now - 901, windows })]) {
    const mod = await loadMod({ agents: [localClaude], claudeSnapshot });
    await mod.refresh();
    assert.match(mod.text(), /Quota unavailable/);
    assert.doesNotMatch(mod.text(), /72%|86%/);
  }
  const remote = await loadMod({ agents: [remoteClaude] });
  await remote.refresh();
  assert.deepEqual(remote.reads, []);
  assert.doesNotMatch(remote.text(), /Quota unavailable/);
});

test("manual refresh skips remote agents and incompatible POSIX homes", async () => {
  const remoteCodex = { ...localCodex, address: "remote/codex-pane" };
  for (const options of [
    { agents: [remoteCodex] },
    { agents: [remoteCodex], platform: "windows", appHome: "C:\\Users\\Test\\Herdr App" },
    { agents: [localCodex], appHome: "C:\\Users\\Test\\Herdr App" },
    { agents: [localCodex], home: "C:\\Users\\Test", appHome: "/override" },
    { agents: [localCodex], appHome: "//server/share/Herdr App" },
  ]) {
    const mod = await loadMod(options);
    await mod.refresh();
    assert.match(mod.text(), /Codex Working/);
    assert.deepEqual(mod.processes, []);
    assert.deepEqual(mod.reads, []);
  }
});
