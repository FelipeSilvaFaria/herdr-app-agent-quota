# Agent Quota

Agent Quota shows running Herdr agents and their status. Under a local Codex, Claude Code, or Antigravity agent, it shows the percentage still available in the 5-hour and 7-day account windows and the time until each window resets. Open it from the command palette or put it in a block of a personal layout.

![Agent Quota](https://raw.githubusercontent.com/FelipeSilvaFaria/herdr-app-agent-quota/8127cc6f71a5efb0d1ecc588fb2cb76ae0d43e9a/preview.png)

[Panel illustration with example data](https://raw.githubusercontent.com/FelipeSilvaFaria/herdr-app-agent-quota/8127cc6f71a5efb0d1ecc588fb2cb76ae0d43e9a/docs/agent-quota-panel.png).

## What you see

- The palette opens a 320 × 390 panel. A 35 px header puts **Agent quota** on the left and **Refresh** on the right when a supported local agent is present. A scrollable list fills the rest of the panel.
- Each row has a status dot, a 13 px agent title and an 11 px status label. The 11 px line below identifies the program and, when different from the title, the space. The focused agent uses the theme's selection background.
- The quota chips sit below the program line. Each shows the window, available percentage and reset countdown. Show the percentage rounded down to a whole number. Use the theme's green at 25% and above, orange from 10% up to 25%, and the theme's red below 10%. Use `#ff9f43` for orange in dark themes and `#9a4600` in light themes. Below 240 px the chips stack so both values remain readable. The preview uses example agents and quotas.

## How it behaves

- Agents are ordered by status. **Needs you** uses the blocked color and appears first, followed by **Done**, **Working** and **Idle**, each in its matching theme color. Agents with an unrecognized status appear last as **Unknown**.
- Click a row to focus that agent's pane. Hover a row to highlight it. Hover a chip to see what its percentage and countdown mean. Use the command palette to open the panel and Escape to close it. The mod has no custom keybindings.
- The panel updates while Herdr is visible. Refresh requests a new Codex or Antigravity reading and rereads the Claude Code status line snapshot. Quotas belong to the accounts signed in to those CLIs.
- A supported local agent awaiting its first report shows **Checking quota…** during a refresh and **Quota unavailable** when neither window has a usable reading. Agents on remote machines and agents from other providers display status without local quota chips.

## Built from

- Put `mod.json`, `main.js`, `quota.js`, `agy-quota.js`, `refresh-codex.py`, `refresh-windows.ps1`, and `claude-statusline.cjs` in `mods/agent-quota/` under Herdr App's home. The manifest has `place` set to `none` and a palette item that runs `mod.open` with `name: "agent-quota"`. For a personal layout, a `block` can use `{"mod":"agent-quota"}` as its `content`. To use it in the sidebar, substitute that content into the Agents block of a personal layout.
- In `main.js`, build a GPUI `View` with a vertical root, a horizontal header and a scrollable vertical list. Read `agents()` at render time, use `theme()` for status and ANSI colors, and use `settings().zoom` with the size callback to measure the width for stacking. Give each row a stable ID from the agent address. Call `run("pane.focus", { pane: agent.pane })` on click.
- In `quota.js`, recognize `codex`, `claude-code`, `claude`, `agy`, `antigravity`, and `antigravity-cli` on local addresses. Resolve the helpers and caches under `appHome()`. Use fixed commands and arguments from the mod and keep pane properties out of collection.
- Run `refresh-codex.py` with Python 3.11 or later and a 30-second command timeout. The helper starts the local Codex App Server, checks the sign-in type, and requests account rate limits. Write only the reading timestamp and supported windows' kinds, remaining percentages and reset times to `codex-quota.json`. Use a process lock and an atomic replacement, with directory mode `0700` and file mode `0600`. Run the helper with `--migrate-only` at initialization to remove the previous version's cache files.
- Run `agy usage --json` with a 15-second timeout. Extract the available Gemini and third-party 5-hour and weekly windows in `agy-quota.js` and keep them in memory. Track validity per window so a partial report retains eligible data. If the agent's model is unknown, display the lowest qualifying remaining percentage for each window.
- On Windows, launch the bundled `refresh-windows.ps1` with built-in Windows PowerShell. The helper runs the local Codex App Server or `agy usage --json` via the corresponding native executable. Keep the Windows results in memory and use the same quota windows, refresh cadence, and expiry as on POSIX.
- Run `claude-statusline.cjs` through Claude Code's `statusLine` command using Node.js. Read its JSON from stdin, normalize only `rate_limits.five_hour` and `rate_limits.seven_day` to remaining percentages, then atomically publish the result and observation time under `data/agent-quota-claude/claude-quota.json`. When local Claude agents are visible, read that file through Herdr.
- Schedule a first refresh and a 30-second tick with GPUI timers. Skip collection while Herdr is hidden or no supported local agent is listed. Refresh Codex and Antigravity at most once every 120 seconds automatically and read the Claude snapshot on each tick. Allow Refresh to bypass the provider interval. Compute reset countdowns from Unix seconds and hide expired, malformed or stale windows. Hide any reading that has not been updated for 15 minutes.

## Watch out

- On macOS and Linux, Codex needs Python 3.11 or later. On Windows, the Codex and Antigravity collectors use built-in Windows PowerShell. Antigravity needs CLI 1.5.22 or later. Claude Code needs Node.js 18 or later and a status line configured for a local subscription that reports the account windows.
- The Codex and Antigravity CLIs can make provider network requests. Claude Code supplies data through its local status line after an API response. The panel reads the most recent local Claude Code snapshot.
- Guard timers and process calls with `checking()` at initialization. The standalone checker can load the UI without a signed-in agent. Live rows, refreshes and sizing need a running Herdr App to verify.

## Done when

- **Agent quota** opens from the palette with only the mod installed. A click on an agent focuses its pane. The four status labels and colors stay readable in the same list, including with no quota to show.
- With a live local Codex, Claude Code, or Antigravity agent and its collector set up, the panel displays its current account windows and reset countdown. Remote rows and expired windows never receive a quota percentage.
- At less than 240 px, both quota chips remain readable in a vertical stack. The list scrolls independently of the header. The Herdr mod checker passes, and the gallery banner illustrates the three providers with example data.
