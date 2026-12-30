# Agent Quota

Agent Quota shows running Herdr agents and their status. Under a local Codex or Antigravity agent, it shows the percentage still available in the 5-hour and 7-day account windows and the time until each window resets. Open it from the command palette or put it in a block of a personal layout.

![Agent Quota](preview.png)

## What you see

- The palette opens a 320 × 390 panel. A 35 px header puts **Agent quota** on the left and **Refresh** on the right when a supported local agent is present. A scrollable list fills the rest of the panel.
- Each row has a status dot, a 13 px agent title and an 11 px status label. The 11 px line below identifies the program and, when different from the title, the space. The focused agent uses the theme's selection background.
- The quota chips sit below the program line. Each shows the window, available percentage and reset countdown. Show the percentage rounded down to a whole number. Use the theme's green at 25% and above, orange from 10% up to 25%, and the theme's red below 10%. Use `#ff9f43` for orange in dark themes and `#9a4600` in light themes. Below 240 px the chips stack so both values remain readable. The preview uses example agents and quotas.

## How it behaves

- Agents are ordered by status. **Needs you** uses the blocked color and appears first, followed by **Done**, **Working** and **Idle**, each in its matching theme color. Agents with an unrecognized status appear last as **Unknown**.
- Click a row to focus that agent's pane. Hover a row to highlight it. Hover a chip to see what its percentage and countdown mean. Use the command palette to open the panel and Escape to close it. The mod has no custom keybindings.
- The panel updates while Herdr is visible. Refresh requests a new Codex reading and rereads the Antigravity report. The windows are account limits, so agents linked to the same local account share the numbers.
- A supported local agent awaiting its first report shows **Checking quota…** during a refresh and **Quota unavailable** when neither window has a usable reading. Agents on remote machines and agents from other providers display status without local quota chips.

## Built from

- Put `mod.json`, `main.js`, `quota.js` and `refresh-codex.py` in `mods/agent-quota/` under Herdr App's home. The manifest has `place` set to `none` and a palette item that runs `mod.open` with `name: "agent-quota"`. For a personal layout, a `block` can use `{"mod":"agent-quota"}` as its `content`. To use it in the sidebar, substitute that content into the Agents block of a personal layout. No bundled mods or external art are required.
- In `main.js`, build a GPUI `View` with a vertical root, a horizontal header and a scrollable vertical list. Read `agents()` at render time, use `theme()` for status and ANSI colors, and use `settings().zoom` with the size callback to measure the width for stacking. Give each row a stable ID from the agent address. Call `run("pane.focus", { pane: agent.pane })` on click.
- In `quota.js`, recognize Codex and the `agy`, `antigravity` and `antigravity-cli` reports on local addresses. Use the [Herdr Agent Quota CLI collector](https://github.com/levi-qiao/herdr-agent-quota) for Codex. Discover it from `~/.config/herdr/plugins.json` by the `herdr-agent-quota` plugin ID, or use `herdr-agent-quota` on `PATH` when there is no registry entry. A personal block can pass an absolute `collectorPath` and `pluginStateDir` in `content.props` for alternate installations.
- Run the Python helper with a 30-second command timeout. Lock the `data/agent-quota` directory's refreshes and run `herdr-agent-quota refresh --provider codex --json` in a private temporary state directory under it. Unset `HERDR_SOCKET_PATH` and set `HERDR_BIN_PATH=/usr/bin/false` to keep the collector disconnected from terminal Herdr. When the collector reports an available Codex snapshot, copy only `fetched_at_unix` and the two supported windows' kinds, remaining percentages and reset times. Atomically write those fields to `codex-quota.json` and return them to the panel. Use `0700` directories and `0600` files. Remove the temporary collector state after each attempt and the three legacy Codex files from this mod's old cache.
- For Antigravity, read `agy-statusline.observation.json` and `agy-statusline.json` from `~/.local/state/herdr/plugins/herdr-agent-quota` or the `pluginStateDir` supplied by the block. Use the newest snapshot with reported windows. The existing plugin's Antigravity status-line hook produces those files.
- Schedule a first refresh and a 30-second tick with GPUI timers and skip work while Herdr is hidden or no supported local agent is listed. Refresh Codex at most once every 120 seconds automatically. The Refresh button passes `--force` to the collector. Compute reset countdowns from Unix seconds, take the available percentage from `remaining_percent`, and drop each expired or malformed window independently. A Codex snapshot older than 15 minutes is also hidden.

## Watch out

- Codex collection uses the compatible collector and Python 3.8 or later on macOS or Linux. Codex must already be signed in. Antigravity needs the collector's existing status-line hook. Users with a different install location can set the block properties above.
- Codex refresh can run a local process and make provider network calls through the collector. For Antigravity, the panel reads the existing local report. The panel matches quota to the local provider, so a user running multiple separate logins for one provider should check which account the collector or status-line hook serves.
- Guard timers and process calls with `checking()` at initialization. The standalone checker can load the UI without a signed-in agent. Live rows, refreshes and sizing need a running Herdr App to verify.

## Done when

- **Agent quota** opens from the palette with only the mod installed. A click on an agent focuses its pane. The four status labels and colors stay readable in the same list, including with no quota to show.
- With a live local Codex agent and a configured collector, the panel displays its unexpired account windows and updates the countdown. With a current Antigravity status-line report, its agent gets the same display. Remote rows and expired windows never receive a misleading percentage.
- At less than 240 px, both quota chips remain readable in a vertical stack. The list scrolls independently of the header. The Herdr mod checker passes, and the preview comes from the rendered panel.
