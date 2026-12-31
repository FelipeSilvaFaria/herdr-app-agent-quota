# Agent Quota for Herdr App

Agent Quota lists your Herdr agents and shows how much of the **5-hour** and **7-day** account limits remains for local Codex, Claude Code, and Antigravity agents. Each quota shows the time until reset. Click an agent to focus its pane. You can open the panel from the command palette, put it in the Agents sidebar, or use both.

Remaining quota is green at **25%** or more, orange from **10%** to below **25%**, and red below **10%**.

![Agent Quota for Codex, Claude Code, and Antigravity, with 5-hour and weekly limits](https://raw.githubusercontent.com/FelipeSilvaFaria/herdr-app-agent-quota/8127cc6f71a5efb0d1ecc588fb2cb76ae0d43e9a/preview.png)

[View the panel illustration with example data](https://raw.githubusercontent.com/FelipeSilvaFaria/herdr-app-agent-quota/8127cc6f71a5efb0d1ecc588fb2cb76ae0d43e9a/docs/agent-quota-panel.png).

## Install the mod

The panel and sidebar use the same Herdr App configuration on macOS, Windows and Linux. Copy the repository's `mods/agent-quota` folder into the `mods` folder in your Herdr App home. The [default Herdr App home](https://herdr.dev/security/#local-storage-encryption-and-retention) is `.config/herdr-app` inside your user home. An existing `HERDR_APP_HOME` takes precedence, followed by `XDG_CONFIG_HOME/herdr-app` if set.

The commands below assume that Git and the Herdr App CLI are on your `PATH`. They are for a first installation. If you already have an `agent-quota` folder in Herdr App, check its contents before copying over it.

### macOS and Linux

```sh
git clone https://github.com/FelipeSilvaFaria/herdr-app-agent-quota.git
cd herdr-app-agent-quota

herdr_app_dir="${HERDR_APP_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/herdr-app}"
mkdir -p "$herdr_app_dir/mods"
cp -R mods/agent-quota "$herdr_app_dir/mods/"
herdr-app check "$herdr_app_dir/mods/agent-quota"
```

### Windows PowerShell

```powershell
git clone https://github.com/FelipeSilvaFaria/herdr-app-agent-quota.git
Set-Location herdr-app-agent-quota

$herdrAppDir = if ($env:HERDR_APP_HOME) {
    $env:HERDR_APP_HOME
} elseif ($env:XDG_CONFIG_HOME) {
    Join-Path $env:XDG_CONFIG_HOME 'herdr-app'
} else {
    Join-Path $HOME '.config\herdr-app'
}
$modsDir = Join-Path $herdrAppDir 'mods'
New-Item -ItemType Directory -Force -Path $modsDir | Out-Null
Copy-Item -Recurse -Path 'mods\agent-quota' -Destination $modsDir
herdr-app check (Join-Path $modsDir 'agent-quota')
```

On any of these platforms, open the command palette and choose **Agent quota**. The panel shows the agent list as soon as agents report a status. Quota values depend on the collector setup below.

## Add Agent Quota to the Agents sidebar

1. With Herdr App running, use **Duplicate layout** in the palette or run the command below to duplicate the default layout as `quota-sidebar`. The new layout is selected automatically. If you already use a personal layout, you can edit its JSON file in the next step.

   ```sh
   herdr-app do layout.clone --name main --as quota-sidebar
   ```

2. Open `layouts/quota-sidebar.json` inside the Herdr App home you used during installation. If you chose a different layout name, open its corresponding JSON file. Find the block with `"id": "agents"`. In the default layout, its `content` points to `sheet-side` with `"part": "agents"`.

3. Replace only that block's `content` object with the following. Keep the block's ID, size and position.

   ```json
   {
     "mod": "agent-quota"
   }
   ```

4. Save the file. Herdr reloads the layout, and the sidebar's Agents block now shows the Agent Quota list. The **Agent quota** command remains available in the palette.

## Set up quota data

- **Codex** needs the [Codex CLI](https://developers.openai.com/codex/cli/) signed in to a ChatGPT account. On Linux and macOS, put `codex` and Python 3.11 or later (`python3`) on the PATH Herdr uses. On Windows, the built-in PowerShell collector looks for `codex.exe` on PATH and then in the Codex desktop app's default installation directory.
- **Claude Code** needs a Claude subscription that reports the 5-hour or 7-day windows and a status line configured as described below. It uses the same setup on Windows, Linux, and macOS.
- **Antigravity** needs Antigravity CLI 1.5.22 or later, signed in locally. The mod runs [`agy usage --json`](https://antigravity.google/docs/cli/commands/usage/#checking-usage-from-your-shell). Put `agy` on the PATH Herdr uses. On Windows, the collector also checks the CLI's default installation directory. If Herdr does not provide the agent's model, the mod shows the lowest available percentage for each window among the reported Gemini and third-party pools.
- **Refresh** requests a new reading from Codex or Antigravity and rereads the latest Claude Code status line report. Quotas belong to the local CLI sign-ins. Agents on remote machines and agents from other providers display their status.

### Connect Claude Code

Use Node.js 18 or later on the PATH Claude Code sees. In `~/.claude/settings.json` (`%USERPROFILE%\.claude\settings.json` on Windows), add a `statusLine` entry that runs the script in your installed mod directory. Use your actual absolute path. On Windows, use forward slashes for compatibility with Git Bash and PowerShell.

```json
{
  "statusLine": {
    "type": "command",
    "command": "node \"C:/Users/you/.config/herdr-app/mods/agent-quota/claude-statusline.cjs\""
  }
}
```

For example, on Linux the path could be `/home/you/.config/herdr-app/mods/agent-quota/claude-statusline.cjs`. If you already have a status line script, keep its entry and have that script also pass the same input JSON to `node /path/to/claude-statusline.cjs`. The exporter's stdout is optional when used this way.

Start a local interactive Claude Code session and send a prompt. Claude Code supplies its [account rate limits](https://code.claude.com/docs/en/statusline#rate-limit-usage) after the first API response on supported plans. The exporter saves just the observed time, remaining percentages, and reset times under `data/agent-quota-claude/claude-quota.json` in the Herdr App home. Herdr reads the latest local report shared by Claude Code sessions and hides expired windows or reports older than 15 minutes. If you use several Claude accounts on the same machine, use the exporter only with the account whose quotas you want to display.

### Update from an earlier version

Copy all the files from the new `mods/agent-quota` folder into your existing mod folder. Remove any `collectorPath` or `pluginStateDir` settings from your layout's Agent Quota blocks. Follow the Claude Code setup above to enable those quotas. If you still use the older collector in Herdr TUI, it has its own configuration and data directory and should be maintained independently.

## Quota storage and security reports

Codex collection requests the account type and rate limits through its [App Server](https://developers.openai.com/codex/app-server/). On macOS and Linux, it writes the quota percentages, reset times, and reading timestamp to `data/agent-quota/codex-quota.json`. The directory uses `0700` and its files use `0600`. The mod migrates the older Codex cache when Python is available and the panel or sidebar loads. Windows Codex and Antigravity readings stay in memory. The Claude Code status line exporter writes its separate local snapshot using the same restricted modes on macOS and Linux. Each quota window expires at its reset time or after 15 minutes without a fresh reading.

For suspected vulnerabilities, follow the [security policy](SECURITY.md).

The [recipe](RECIPE.md) covers how to rebuild the mod and how it reads and refreshes quota data.

## License

This mod is released under the [MIT License](LICENSE).
