# Agent Quota for Herdr App

Agent Quota lists your Herdr agents and shows how much of the **5-hour** and **7-day** account limits remains for local Codex and Antigravity agents. Each quota shows the time until reset. Click an agent to focus its pane. You can open the panel from the command palette, put it in the Agents sidebar, or use both.

Remaining quota is green at **25%** or more, orange from **10%** to below **25%**, and red below **10%**.

![Agent Quota for Codex and Antigravity, with 5-hour and weekly limits](preview.png)

[View the original panel screenshot with example data](docs/agent-quota-panel.png).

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

- **Codex on macOS and Linux** needs the [Codex CLI](https://developers.openai.com/codex/cli/) signed in to a ChatGPT account and Python 3.11 or later. Put `codex` and `python3` on the PATH Herdr App uses.
- **Antigravity on macOS and Linux** needs Antigravity CLI 1.5.22 or later, signed in on the same machine. Put `agy` on the PATH Herdr App uses. The mod calls [`agy usage --json`](https://antigravity.google/docs/cli/commands/usage/#checking-usage-from-your-shell). If Herdr does not provide the agent's model, the mod shows the lowest available percentage for each window among the reported Gemini and third-party pools.
- **Windows** uses built-in Windows PowerShell. Sign in to the local Windows Codex or Antigravity CLI. The collector looks for `codex.exe` and `agy.exe` on the Herdr process's PATH and also checks the default install locations for the Codex desktop app and the Antigravity CLI. Windows keeps the quota readings in memory. Linux and macOS use the collectors above.
- **Refresh** requests a new reading for the supported local providers present in the list. Quotas belong to the local CLI sign-ins. Agents on remote machines and agents from other providers display their status.

### Update from an earlier version

Copy all the files from the new `mods/agent-quota` folder into your existing mod folder. Remove any `collectorPath` or `pluginStateDir` settings from your layout's Agent Quota blocks. The app uses the local CLIs and their existing sign-ins. If you still use the older collector in Herdr TUI, it has its own configuration and data directory and should be maintained independently.

## Codex cache and security reports

On macOS and Linux, Codex collection requests the account type and rate limits through its [App Server](https://developers.openai.com/codex/app-server/). Only the quota percentages, reset times and reading timestamp are written to `data/agent-quota/codex-quota.json` under the Herdr App home. The directory uses `0700` and its files use `0600`. The mod migrates the older Agent Quota cache when Python is available and the panel or sidebar loads. Antigravity percentages and reset times stay in memory. Each quota window expires at its reset time or after 15 minutes without a fresh reading.

For suspected vulnerabilities, follow the [security policy](SECURITY.md).

The [recipe](RECIPE.md) covers how to rebuild the mod and how it reads and refreshes quota data.

## License

This mod is released under the [MIT License](LICENSE).
