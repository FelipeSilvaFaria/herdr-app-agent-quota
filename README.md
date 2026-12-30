# Agent Quota for Herdr App

Agent Quota lists your Herdr agents and shows how much of the **5-hour** and **7-day** account limits remains for local Codex and Antigravity agents. Each quota shows the time until reset. Click an agent to focus its pane. You can open the panel from the command palette, put it in the Agents sidebar, or use both.

Remaining quota is green at **25%** or more, orange from **10%** to below **25%**, and red below **10%**.

![Agent Quota showing example agents and limits](preview.png)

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

- **Codex on macOS and Linux** needs Python 3.8 or later on `PATH` as `python3` and the `herdr-agent-quota` executable. The mod looks for the collector in `~/.config/herdr/plugins.json`, and if there is no matching entry, on `PATH`. Sign in to Codex on the machine running the app.
- **Antigravity** reads the current report from the collector's Antigravity status-line hook. The mod looks for that report in `~/.local/state/herdr/plugins/herdr-agent-quota` by default. If the hook uses a different location, use the directory specified by `HERDR_PLUGIN_STATE_DIR` in its command.
- If either path differs on your machine, the sidebar block accepts `collectorPath` and `pluginStateDir` under `content.props`. Use the absolute path to the collector executable and the absolute path to the Antigravity report directory, respectively. The panel's **Refresh** button requests a new Codex reading and rereads the latest Antigravity report.
- **Windows** can use the palette panel and sidebar for agent status. Codex collection in this build calls Unix tools. Installing the Antigravity hook on native Windows and collecting either provider's quotas via WSL have not been verified.
- These are account limits. Agents using the same local account share the values. Remote agents and other providers appear in the list with their status.

### Install the compatible collector on macOS or Linux

If you do not already have the `herdr-agent-quota` collector, use [v1.3.0](https://github.com/levi-qiao/herdr-agent-usage/tree/v1.3.0), which has the binary, plugin ID and report format expected by the mod. Follow that version's Herdr TUI and Rust prerequisites before running the installer. The [upstream project name changed to `herdr-agent-usage`](https://github.com/levi-qiao/herdr-agent-usage/blob/main/CHANGELOG.md#163---2026-09-26) in later releases.

```sh
git clone --branch v1.3.0 https://github.com/levi-qiao/herdr-agent-usage.git herdr-agent-quota
cd herdr-agent-quota
./install.sh --agent codex,agy
```

Pass just `codex` or `agy` to install the integration for one agent. Restart any Antigravity session that was already running so it loads the status-line hook.

## Codex cache and security reports

On macOS and Linux, the mod stores the last Codex quota percentages, reset times and reading timestamp in `data/agent-quota/codex-quota.json` under the Herdr App home. The directory is accessible only to the current user (`0700`), and the files use `0600`. The collector writes its full report to private temporary state, which the mod removes after the request. The first Codex refresh after an update removes the older reports and refresh markers from this mod's cache directory.

For suspected vulnerabilities, follow the [security policy](SECURITY.md).

The [recipe](RECIPE.md) covers how to rebuild the mod and how it reads and refreshes quota data.

## License

This mod is released under the [MIT License](LICENSE).
