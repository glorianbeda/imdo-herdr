import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { run, openOverlay, spaces } from "herdr";
import { icon, neoCard, neoButton, neoBadge, statusMeta, quotaColor } from "./ui.js";
import { getQuota, refreshQuota } from "./quota.js";
import { focusWorkerTerminal, spawnWorkerSession, autoDispatchTasks, switchCenterView, resetAgentSession } from "./actions.js";

function renderWorkerCard(w, t, snapshot) {
  const sm = statusMeta(w.status, t);
  const accent = w.color || sm.color;
  const initials = (w.name || "W").slice(0, 2).toUpperCase();
  const isWorking = w.status === "working" || w.status === "in_progress";
  const borderCol = w.focused ? t.accent : isWorking ? t.working : w.status === "blocked" ? t.blocked : t.border;
  const trackLabel = w.unmanaged ? "LIVE" : w.track === "discuss" ? "ANALYST" : w.track === "deploy" ? "DEPLOY" : `TRACK ${w.track}`;

  return neoCard(t, {
    borderColor: borderCol,
    bg: w.focused ? (t.selected ?? "#272347") : (t.surface ?? "#191c2a"),
    radius: 12,
    pad: 10,
    gap: 6,
  })
    .id(`worker-card-${w.id}`)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover ?? "#25293d"))
    .on_click(() => {
      if (w.terminal || w.pane) {
        focusWorkerTerminal(w);
      } else {
        spawnWorkerSession(w, "", snapshot);
      }
    })
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          h_flex()
            .items_center()
            .gap(8)
            .min_w_0()
            .flex_1()
            .child(
              h_flex()
                .size(30)
                .flex_none()
                .rounded(9)
                .bg(accent)
                .border_2()
                .border_color("#05060a")
                .items_center()
                .justify_center()
                .text_color("#0b0c12")
                .text_size(11)
                .font_bold()
                .child(initials)
            )
            .child(
              v_flex()
                .min_w_0()
                .flex_1()
                .gap(1)
                .child(
                  h_flex()
                    .items_center()
                    .gap(5)
                    .child(div().text_size(12.5).font_bold().text_color(t.foreground).truncate().child(w.name))
                    .child(div().size(7).rounded_full().flex_none().bg(sm.color).when(isWorking, (el) => el.loop("opacity", { from: 0.35, to: 1, period: 900 })))
                )
                .child(div().text_size(10).text_color(t.muted).truncate().child(w.label || w.app || "Agent"))
            )
        )
        .child(neoBadge(sm.label, sm.color, sm.ink, { px: 5, h: 17, size: 8.5 }))
    )
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(6)
        .pt(2)
        .child(
          div()
            .flex_1()
            .min_w_0()
            .text_size(11)
            .text_color(w.liveTitle ? t.foreground : t.dim)
            .truncate()
            .child(w.liveTitle || "Ready for assignment...")
        )
        .child(neoBadge(trackLabel, t.raised ?? "#212536", t.muted, { border: t.border, px: 5, h: 16, size: 8 }))
    )
    .when(Boolean(w.terminal), (el) =>
      el.child(
        h_flex()
          .items_center()
          .justify_between()
          .pt(2)
          .child(div().text_size(9.5).text_color(t.dim).child(`term: ${w.terminal}`))
          .child(
            h_flex()
              .items_center()
              .gap(6)
              .child(
                div()
                  .id(`w-clr-${w.id}`)
                  .px(5)
                  .h(16)
                  .rounded(5)
                  .bg(t.raised)
                  .border_1()
                  .border_color(t.border)
                  .flex()
                  .items_center()
                  .text_size(8.5)
                  .font_bold()
                  .text_color(t.muted)
                  .cursor_pointer()
                  .tooltip("Sesi baru (/clear) di tab ini")
                  .hover((s) => s.bg(t.blocked).text_color("#0b0c12"))
                  .on_click((_e, cx) => {
                    cx.stop_propagation();
                    resetAgentSession(w.terminal, w.name);
                  })
                  .child("NEW")
              )
              .child(div().text_size(9.5).font_bold().text_color(t.accent).child("FOCUS ->"))
          )
      )
    );
}

export function renderWorkersSidebar(view, t) {
  const snapshot = view.snapshot;
  const merged = view.mergedWorkers;
  const activeSpace = spaces().find((s) => s.active) ?? null;
  const activeMachine = activeSpace?.machine ?? null;
  const machLabel = activeMachine ? activeMachine : "local";
  const q = getQuota(activeMachine);
  const weekly = q.buckets?.find((b) => b.window === "weekly");
  const fiveH = q.buckets?.find((b) => b.window === "5h");

  // Left sidebar shows ONLY non-idle workers/sessions belonging to the active machine.
  const isBusy = (s) => {
    const v = String(s ?? "idle").toLowerCase();
    return v !== "idle" && v !== "";
  };
  const machineWorkers = merged.filter((w) => (w.machine ?? null) === activeMachine);
  const visibleWorkers = machineWorkers.filter((w) => isBusy(w.status));
  const idleHidden = machineWorkers.length - visibleWorkers.length;

  const activeCount = visibleWorkers.filter((w) => w.status === "working" || w.status === "in_progress").length;
  const blockedCount = visibleWorkers.filter((w) => w.status === "blocked").length;
  const projName = snapshot?.info?.projectName ?? activeSpace?.name ?? "workspace";
  const dirTip = snapshot?.info?.isCustom
    ? `Custom dir: ${snapshot.info.dir}`
    : snapshot?.info?.remoteFolder || snapshot?.info?.dir || projName;

  return v_flex()
    .size_full()
    .min_h(0)
    .bg(t.chrome)
    .p(10)
    .gap(10)
    // Brand Header
    .child(
      h_flex()
        .h(34)
        .flex_none()
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          h_flex()
            .items_center()
            .gap(8)
            .min_w_0()
            .child(
              h_flex()
                .size(28)
                .flex_none()
                .rounded(8)
                .bg(t.accent)
                .border_2()
                .border_color("#05060a")
                .items_center()
                .justify_center()
                .child(icon("bolt", 15, "#0b0c12"))
            )
            .child(
              v_flex()
                .min_w_0()
                .child(div().text_size(12.5).font_bold().text_color(t.foreground).child("IMDO HARNESS"))
                .child(div().text_size(9.5).text_color(t.dim).truncate().child(projName))
            )
        )
        .child(
          neoButton("sb-add-worker", "", t, {
            icon: "plus",
            h: 26,
            px: 7,
            tooltip: "Add Worker Agent",
            onClick: () => openOverlay({ mod: "imdo-harness", kind: "dialog", width: 380, height: 300, props: { role: "dialog", kind: "add_worker" } }),
          })
        )
    )
    // Machine & Directory Switcher Bar
    .child(
      h_flex()
        .flex_none()
        .gap(6)
        .child(
          h_flex()
            .id("sb-switch-machine")
            .h(28)
            .flex_1()
            .min_w_0()
            .px(8)
            .gap(5)
            .items_center()
            .rounded(9)
            .bg(t.surface)
            .border_t_1()
            .border_l_1()
            .border_r_2()
            .border_b_3()
            .border_color(activeMachine ? t.working : t.border)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .tooltip(`Machine: ${activeMachine ?? "This computer"} — click to switch`)
            .on_click(() =>
              openOverlay({ mod: "imdo-harness", kind: "dialog", width: 440, height: 390, props: { role: "dialog", kind: "switch_machine" } })
            )
            .child(icon("server", 12, activeMachine ? t.working : t.done))
            .child(div().text_size(10).font_bold().text_color(t.foreground).truncate().flex_1().child(machLabel))
        )
        .child(
          h_flex()
            .id("sb-switch-dir")
            .h(28)
            .flex_1()
            .min_w_0()
            .px(8)
            .gap(5)
            .items_center()
            .rounded(9)
            .bg(t.surface)
            .border_t_1()
            .border_l_1()
            .border_r_2()
            .border_b_3()
            .border_color(snapshot?.info?.isCustom ? t.blocked : t.border)
            .cursor_pointer()
            .hover((s) => s.bg(t.hover))
            .tooltip(`${dirTip} — click to switch directory`)
            .on_click(() =>
              openOverlay({ mod: "imdo-harness", kind: "dialog", width: 480, height: 420, props: { role: "dialog", kind: "switch_dir" } })
            )
            .child(icon("folder", 12, snapshot?.info?.isCustom ? t.blocked : t.accent))
            .child(div().text_size(10).font_bold().text_color(t.foreground).truncate().flex_1().child(projName))
        )
    )
    // Compact Antigravity Quota Strip
    .child(
      v_flex()
        .id("sb-quota-strip")
        .flex_none()
        .px(9)
        .py(6)
        .gap(3)
        .rounded(10)
        .bg(t.surface)
        .border_2()
        .border_color(t.border)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click(() => refreshQuota({ force: true, machine: activeMachine }))
        .tooltip("Click to refresh Antigravity quota")
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(6)
            .child(
              h_flex()
                .items_center()
                .gap(5)
                .child(icon("gauge", 13, t.accent))
                .child(div().text_size(10).font_bold().text_color(t.muted).child("AGY"))
            )
            .child(
              h_flex()
                .gap(6)
                .items_center()
                .child(
                  neoBadge(
                    `WK ${weekly?.pct != null ? `${Math.round(weekly.pct)}%` : "--"}`,
                    weekly?.pct != null ? quotaColor(weekly.pct, t) : t.raised,
                    weekly?.pct != null ? "#0b0c12" : t.muted,
                    { px: 5, h: 18, size: 9 }
                  )
                )
                .child(
                  neoBadge(
                    `5H ${fiveH?.pct != null ? `${Math.round(fiveH.pct)}%` : "--"}`,
                    fiveH?.pct != null ? quotaColor(fiveH.pct, t) : t.raised,
                    fiveH?.pct != null ? "#0b0c12" : t.muted,
                    { px: 5, h: 18, size: 9 }
                  )
                )
            )
        )
        .when(Boolean(q.accountEmail), (el) =>
          el.child(div().text_size(9).text_color(t.dim).truncate().child(q.accountEmail))
        )
    )
    // Section Header + Counts
    .child(
      h_flex()
        .flex_none()
        .items_center()
        .justify_between()
        .px(2)
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(icon("workers", 13, t.muted))
            .child(div().text_size(10.5).font_bold().text_color(t.muted).child(`ACTIVE (${visibleWorkers.length})`))
        )
        .child(
          h_flex()
            .gap(4)
            .when(activeCount > 0, (el) => el.child(neoBadge(`${activeCount} RUN`, t.working, "#0b0c12", { h: 16, size: 8.5, px: 5 })))
            .when(blockedCount > 0, (el) => el.child(neoBadge(`${blockedCount} WAIT`, t.blocked, "#0b0c12", { h: 16, size: 8.5, px: 5 })))
            .when(idleHidden > 0, (el) => el.child(neoBadge(`${idleHidden} IDLE`, t.raised, t.dim, { border: t.border, h: 16, size: 8, px: 5 })))
        )
    )
    // Scrollable Active Worker Session Cards (idle & other-machine cards hidden)
    .child(
      v_flex()
        .id("workers-scroll")
        .flex_1()
        .min_h(0)
        .gap(8)
        .overflow_y_scrollbar()
        .pr(2)
        .when(visibleWorkers.length === 0, (el) =>
          el.child(
            neoCard(t, { pad: 14, gap: 7, borderColor: t.border })
              .child(
                h_flex()
                  .items_center()
                  .gap(6)
                  .child(div().size(8).rounded_full().bg(t.idle))
                  .child(div().text_size(11.5).font_bold().text_color(t.foreground).child(`No active workers on ${machLabel}`))
              )
              .child(
                div()
                  .text_size(10.5)
                  .text_color(t.dim)
                  .child(idleHidden > 0 ? `${idleHidden} idle workers ready in Dashboard. Dispatch a task or start /discuss to wake them up.` : "Switch machine or start a session to see live cards here.")
              )
          )
        )
        .children(visibleWorkers.map((w) => renderWorkerCard(w, t, snapshot)))
    )
    // Bottom Actions Bar
    .child(
      v_flex()
        .flex_none()
        .gap(6)
        .pt(6)
        .border_t_1()
        .border_color(t.border)
        .child(
          h_flex()
            .gap(6)
            .child(
              neoButton("sb-auto-assign", "AUTO ASSIGN", t, {
                solid: true,
                bg: t.solid,
                fg: t.solid_foreground,
                icon: "bolt",
                h: 30,
                size: 10.5,
                onClick: () => autoDispatchTasks(snapshot, merged),
              }).flex_1()
            )
            .child(
              neoButton("sb-flow-btn", "", t, {
                icon: "flow",
                h: 30,
                px: 9,
                tooltip: "Open Agent Flow Network (n8n view)",
                onClick: () => switchCenterView("flow-view"),
              })
            )
        )
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(6)
            .child(
              neoButton("sb-new-note", "+ Note", t, {
                h: 26,
                px: 9,
                size: 10.5,
                onClick: () => openOverlay({ mod: "imdo-harness", kind: "dialog", width: 0.84, height: 0.78, props: { role: "dialog", kind: "add_note" } }),
              })
            )
            .child(
              h_flex()
                .gap(4)
                .child(
                  neoButton("sb-switch-layout", "", t, {
                    icon: "panel",
                    h: 26,
                    px: 7,
                    tooltip: "Switch Herdr Layout (ctrl-shift-l)",
                    onClick: () => run("layout.switch"),
                  })
                )
                .child(
                  neoButton("sb-settings", "", t, {
                    icon: "settings",
                    h: 26,
                    px: 7,
                    tooltip: "Settings",
                    onClick: () => run("app.settings"),
                  })
                )
            )
        )
    );
}
