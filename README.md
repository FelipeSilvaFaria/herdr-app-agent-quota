# Agent Quota for Herdr App

Agent Quota lists your Herdr agents and shows how much of the **5-hour** and **7-day** account limits remains for local Codex and Antigravity agents. Each quota shows the time until reset. Click an agent to focus its pane. You can open the panel from the command palette, put it in the Agents sidebar, or use both.

![Agent Quota showing example agents and limits](preview.png)

## Install on Linux

Herdr App needs to be installed. For Codex limits, install the [Herdr Agent Quota collector](https://github.com/levi-qiao/herdr-agent-quota#install) and sign in to Codex. For Antigravity limits, configure the same plugin's Antigravity status-line hook. The agent list is available even when a quota source has no data yet.

Run these commands for a first installation. If you already have an `agent-quota` mod folder, check its contents before copying over it.

```sh
git clone https://github.com/FelipeSilvaFaria/herdr-app-agent-quota.git
cd herdr-app-agent-quota

herdr_app_dir="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
mkdir -p "$herdr_app_dir/mods"
cp -R mods/agent-quota "$herdr_app_dir/mods/"
herdr-app check "$herdr_app_dir/mods/agent-quota"
```

In Herdr App, open the command palette and choose **Agent quota**. The panel's **Refresh** button requests a new Codex reading and rereads the latest Antigravity report.

## Add Agent Quota to the Agents sidebar

1. With Herdr App running, duplicate the default layout. This selects the new layout. If you already use a personal layout, you can edit its JSON file in the next step.

   ```sh
   herdr-app do layout.clone --name main --as quota-sidebar
   ```

2. Open `~/.config/herdr-app/layouts/quota-sidebar.json`, or the corresponding file under your `HERDR_APP_HOME`. Find the block with `"id": "agents"`. In the default layout, its `content` points to `sheet-side` with `"part": "agents"`.

3. Replace only that block's `content` object with the following. Keep the block's ID, size and position.

   ```json
   {
     "mod": "agent-quota"
   }
   ```

4. Save the file. Herdr reloads the layout, and the sidebar's Agents block now shows the Agent Quota list. The **Agent quota** command remains available in the palette.

## If no quota appears

- **Codex** uses the collector registered in `~/.config/herdr/plugins.json`. If there is no entry for `herdr-agent-quota`, the mod looks for the executable on `PATH`.
- **Antigravity** needs a current status-line report. The default report directory is `~/.local/state/herdr/plugins/herdr-agent-quota`.
- If either path differs on your machine, the sidebar block accepts `collectorPath` and `pluginStateDir` under `content.props`. Use the absolute path to the collector executable and the absolute path to the Antigravity report directory, respectively.
- These are account limits. Agents using the same local account share the values. Remote agents and other providers appear in the list with their status.

The [recipe](RECIPE.md) covers how to rebuild the mod and how it reads and refreshes quota data.
