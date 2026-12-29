# IMDO Harness

A soft-rounded dark-mode neo-brutalist Herdr workspace designed around the `imdo-skills` workflow: raw notes, option-driven `/discuss` cards, dual-track Kanban, named worker session cards, a live Deployer controller, live Antigravity quota bars, and an 8-node n8n-style pipeline graph.

![IMDO Harness](preview.png)

## What you see

Three rounded, thick-bordered columns (`radius: 14`, `border: 2px #363b54`) over an obsidian canvas (`#0b0c12`), `gap: 10`, `padding: 10`:

- **Left sidebar (`workers-sidebar`, 292px):** Replaces Herdr's default Spaces list. Top brand header (`IMDO HARNESS`, project name, `+` add worker button), compact `AGY` quota pill (`WK %` and `5H %`), scrollable **Worker Session Cards** (`Vex · Analyst`, `Kael · Frontend`, `Nora · Backend`, `Raka · Verifier`, `Sora · Deployer` plus any live unmanaged Herdr agent sessions), and bottom actions (`AUTO ASSIGN`, Flow shortcut, `+ Note`, layout switch, Settings).
- **Center column (`work`):**
  - **Top bar (`tabs-row`, 50px):** View switcher pills (`TERM`, `KANBAN`, `NOTES`, `FLOW`), active tab pills with close buttons, `+` new tab, `DASH` right-panel toggle, and window buttons where `window().buttons` is true.
  - **Center stack (`center-stack`):** Switches between:
    - `terminal-view`: Active Herdr terminal tab with custom `imdo-harness` pane header (`34px`, branch pill, status badge, R/D/Z/x buttons).
    - `kanban-view`: 6-column Kanban (`RAW NOTES`, `DISCUSS / PICK`, `TODO (A/B)`, `IN PROGRESS`, `VERIFY (C)`, `DONE / DEPLOY`) plus an undone task strip.
    - `discuss-view`: Left raw notes inbox + inline note composer; right interactive **Discuss Option Picker** with clickable `A/B/C` cards, `REC` badges, pros/cons, and `GENERATE /IMPROVEMENTS`.
    - `flow-view`: 8-node serpentine **n8n-style pipeline graph** (`730×316`) drawn over a subtle `#1a1e2e` grid using cubic-bezier connectors, port dots, status glows, and a click-to-inspect detail panel underneath.
- **Right dashboard (`dashboard-panel`, 360px):** Scrollable cards for **Antigravity Quota** (live Weekly & 5-Hour progress bars + reset countdowns), **Workers Roster** (`+ Add`, `AUTO-ASSIGN TASKS`, `FLOW`), **Pending Tasks** progress bar & run triggers, **Notes & Discuss** awaiting items, and **Deployer** (`/release`, `MINOR +1`, `MAJOR`).

## How it behaves

- `working`: Cyan `#22d3ee` border + pulsing dot (native `.loop("opacity", ...)`).
- `blocked` / `awaiting_user`: Amber `#facc15` border & `CHOOSE` / `BLOCKED` badge.
- `done` / `decided` / `completed`: Lime `#a3e635` border & `DONE` badge.
- `pending` / `raw`: Violet `#a78bfa` badge.
- `idle`: Slate `#6e7694`.
- Clicking a worker card focuses its terminal (or spawns a new `agy` tab if idle/unattached).
- Clicking any option card in `NOTES` persists `selected` into `.imdo/discussions.json` and auto-marks the note/discussion `decided` once all questions are answered.
- Clicking `DASH` toggles `dashboard-panel`; `TERM`/`KANBAN`/`NOTES`/`FLOW` switch `center-stack`.
- Clicking `AGY` quota strip or refresh forces `agy usage --json` refresh (auto-polled every 60s only by the dashboard copy while `window()?.visible !== false`).

## Built from

- Layout: `layouts/imdo.json` (root `row`, `titlebar: "none"`, `theme: "imdo-dark"`, `preview: "layouts/imdo.svg"`).
- Theme: `themes/imdo-dark.json`.
- Single mod package: `mods/imdo-harness/` (`mod.json`, `main.js`, `ui.js`, `quota.js`, `state.js`, `actions.js`, `view_workers.js`, `view_tabs.js`, `view_pane.js`, `view_dashboard.js`, `view_kanban.js`, `view_discuss.js`, `view_flow.js`, `view_dialogs.js`, `icons/*.svg`).
- Herdr APIs: `spaces`, `agents`, `panes`, `terminals`, `focused`, `layout`, `theme`, `shared`/`setShared`, `props`, `window`, `checking`, `openOverlay`, `closeOverlay`, `notify`, `run`, `hc`, `exec`, `readTextFile`, `writeTextFile`, `appHome`, `home`.
- GPUI APIs: `div`, `svg`, `PathBuilder` (`stroke`, `move_to`, `line_to`, `cubic_bezier_to`, `dash_array`), `globalThis.window.paint_path`, `h_flex`, `v_flex`, `Input`/`InputState`, `Textarea`/`TextareaState`.
- External commands: `agy usage --json` (quota), `bash` (scanning `docs/improvements/` & `git describe --tags`), `mkdir -p`, `hc send`.

## Watch out

- `install.sh` defaults to **copy** mode because Herdr's file watcher does not always hot-reload edits through directory symlinks.
- `Input`, `InputState`, `Textarea`, and `TextareaState` are exported from `"gpui-base"`, not `"gpui-kit"`.
- `div().bg(...)` expects a color string; `Background.checkerboard(...)` cannot be passed to `div().bg(...)` directly. Draw grids with `PathBuilder.stroke(1)` + `window.paint_path`.
- When running `install.sh` while `imdo` is active, overwrite files in place instead of removing `layouts/imdo.json` first so Herdr doesn't fall back to `main`.
- Remote spaces cannot scan remote `docs/improvements/` directly from the local `bash` call; local `.imdo/` state is stored under `~/.config/herdr-app/data/imdo/<machine>-<space>`.

## Done when

- `herdr-app check ~/.config/herdr-app/mods/imdo-harness` exits 0 with `check passed`.
- `herdr-app do layout.switch --name imdo` loads with no `layout.error`.
- Left sidebar shows Worker Session Cards (no Herdr Spaces tab) and live `AGY` quota badges.
- Right dashboard displays live Weekly and 5-Hour Antigravity quota percentages from `agy usage --json`.
- `FLOW` displays all 8 serpentine nodes with smooth cubic-bezier connectors and clickable node inspector.
- `KANBAN` displays all 6 columns and undone task strip; `NOTES` renders raw note composer and clickable `A/B/C` option cards.
