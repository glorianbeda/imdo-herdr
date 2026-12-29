# IMDO Harness for Herdr

Custom **Herdr app** layout and mod built from scratch around **`imdo-skills`**, styled in **soft-rounded dark-mode neo-brutalism**.

![IMDO Harness](preview.png)

## Features

- **No default Spaces sidebar** — left panel shows live **Worker Session Cards** (custom agent names like `Vex · Analyst`, `Kael · Frontend`, `Nora · Backend`, `Raka · Verifier`, `Sora · Deployer` + live unmanaged agent sessions) with status, active task, terminal address, and 1-click focus.
- **Top View Switcher** — switch the center workspace instantly between **TERM** (live terminals), **KANBAN** (board + undone tasks list), **NOTES** (raw notes inbox + interactive A/B/C `/discuss` option picker), and **FLOW** (n8n-style agent progress pipeline graph).
- **Machine & Directory Switcher** — top left pills switch between **This computer** / any remote SSH machine (`hc machine ls`) and switch Herdr spaces, browse a local folder (`pickFolder`), or override any custom project path.
- **Antigravity Quota + Active Account Email** — shows live `Weekly Limit` & `5-Hour Limit` remaining %, reset countdowns, and the active signed-in email (read from `agy`'s CLI log).
- **Per-Stage Model Routing** — live model list from `agy models` (Helium / Hydrogen, Low / Med / High / XHigh) with clickable chips for **Default**, **Discuss**, **Track A (FE)**, **Track B (BE)**, **Track C (Verifier)**, and **Deployer** — automatically passed as `--model <id>` when spawning `agy`.
- **n8n-Style Pipeline Network (`FLOW`)** — 8-node serpentine graph with smooth dashed/solid cubic-bezier connectors, port dots, live pulsing status indicators, and a click-to-inspect detail panel.
- **Soft-Rounded Neo-Brutalism Dark Mode (`themes/imdo-dark.json`)** — obsidian canvas (`#0b0c12`), crisp thick bevel borders (`#363b54`), electric lime (`#a3e635`), cyber cyan (`#22d3ee`), acid amber (`#facc15`), hot coral (`#fb7185`), and electric violet (`#a78bfa`).

## Install

```bash
git clone https://github.com/glorianbeda/imdo-herdr.git
cd imdo-herdr
./install.sh
herdr-app do layout.switch --name imdo
```

Use `./install.sh --uninstall` to remove it cleanly, or `ctrl-shift-l` to cycle layouts anytime.

## Official GitHub Workflow (Standalone Repo vs Fork)

Because this harness is built **from scratch** (not modified from `runkids/skillshare`), host it as a **standalone GitHub repository** (`glorianbeda/imdo-herdr`) rather than a fork:

1. Create the repo & push:
   ```bash
   gh repo create glorianbeda/imdo-herdr --public --source=. --push --description "Custom IMDO workflow harness layout for Herdr (soft-rounded dark neo-brutalism)"
   gh repo edit glorianbeda/imdo-herdr --add-topic herdr-layout
   ```
2. Adding the topic `herdr-layout` lets Herdr's directory (`herdr.dev/layouts`) discover it automatically alongside `RECIPE.md` and `preview.png`.
3. Edit files in this repo, run `./install.sh` to copy into `~/.config/herdr-app/` (triggers reliable hot-reload + `herdr-app check`), then commit & push normally.
4. For future official updates, tag releases (`v1.0.0`, `v1.1.0`, ...) using the `/release-publish` skill from `imdo-skills`.

## Pairing with `imdo-skills`

Works seamlessly with [glorianbeda/imdo-skills](https://github.com/glorianbeda/imdo-skills) using `.imdo/` (`notes.json`, `discussions.json`, `workers.json`, `state.json`) and `docs/improvements/`.
