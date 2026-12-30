import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { openOverlay } from "herdr";
import { icon, neoCard, neoButton, neoBadge, statusMeta } from "./ui.js";
import { sendTaskToWorker, autoDispatchTasks, switchCenterView, triggerDiscussForNote, triggerImprovementsForDiscussion, triggerDeploy } from "./actions.js";

function columnShell(title, count, color, t, children) {
  return v_flex()
    .w(196)
    .flex_none()
    .h_full()
    .min_h(0)
    .bg(t.surface)
    .rounded(12)
    .border_t_2()
    .border_l_2()
    .border_r(3)
    .border_b(4)
    .border_color(t.border)
    .p(7)
    .gap(7)
    .child(
      h_flex()
        .flex_none()
        .items_center()
        .justify_between()
        .pb(4)
        .border_b_1()
        .border_color(t.border)
        .child(
          h_flex()
            .items_center()
            .gap(6)
            .child(div().size(8).rounded_full().bg(color))
            .child(div().text_size(10.5).font_bold().text_color(t.foreground).child(title))
        )
        .child(neoBadge(String(count), color, "#0b0c12", { h: 16, px: 5, size: 8.5 }))
    )
    .child(
      v_flex()
        .flex_1()
        .min_h(0)
        .gap(7)
        .overflow_y_scrollbar()
        .children(children)
    );
}

function taskCard(tk, t, snapshot, merged) {
  const sm = statusMeta(tk.status, t);
  const trackCol = tk.track === "A" ? "#22d3ee" : tk.track === "B" ? "#facc15" : "#fb7185";
  const matchWorker =
    merged.find((w) => !w.unmanaged && w.track === tk.track && w.status === "idle") ??
    merged.find((w) => !w.unmanaged && w.track === tk.track) ??
    merged[0];

  return neoCard(t, { bg: t.canvas, borderColor: tk.status === "in_progress" ? t.working : t.border, pad: 8, gap: 5, radius: 10 })
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .child(neoBadge(tk.id, trackCol, "#0b0c12", { h: 16, px: 5, size: 8.5 }))
        .child(neoBadge(sm.label, sm.color, sm.ink, { h: 15, px: 4, size: 8 }))
    )
    .child(div().text_size(11).font_semibold().text_color(t.foreground).child(tk.title))
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .pt(2)
        .child(div().text_size(9.5).text_color(t.dim).truncate().child(matchWorker ? matchWorker.name : tk.assignee))
        .when(tk.status === "in_progress", (el) =>
          el.child(neoBadge("LOCKED", t.working, "#0b0c12", { h: 17, px: 6, size: 8 }))
        )
        .when(tk.status === "pending" && Boolean(matchWorker), (el) =>
          el.child(
            neoButton(`kb-run-${tk.id}`, "RUN", t, {
              icon: "play",
              iconSize: 9,
              h: 20,
              px: 6,
              size: 8.5,
              onClick: () => sendTaskToWorker(matchWorker, tk, snapshot),
            })
          )
        )
    );
}

export function renderKanbanView(view, t) {
  const snapshot = view.snapshot;
  const merged = view.mergedWorkers;
  const notes = snapshot?.notes ?? [];
  const discs = snapshot?.discussions ?? [];
  const tasks = snapshot?.tasks ?? [];

  const rawNotes = notes.filter((n) => n.status === "raw");
  const discussItems = [
    ...discs.filter((d) => d.status === "awaiting_user").map((d) => ({ kind: "disc", ...d })),
    ...notes.filter((n) => n.status === "discussing").map((n) => ({ kind: "note", ...n })),
  ];
  const todoTasks = tasks.filter((tk) => tk.track !== "C" && tk.status === "pending");
  const decidedDiscs = discs.filter((d) => d.status === "decided");
  const inProgressTasks = tasks.filter((tk) => tk.track !== "C" && tk.status === "in_progress");
  const verifyTasks = tasks.filter((tk) => tk.track === "C" && tk.status !== "completed");
  const doneTasks = tasks.filter((tk) => tk.status === "completed");
  const undoneAll = tasks.filter((tk) => tk.status !== "completed");

  return v_flex()
    .size_full()
    .min_h(0)
    .bg(t.chrome)
    .p(12)
    .gap(10)
    // Header
    .child(
      h_flex()
        .flex_none()
        .items_center()
        .justify_between()
        .gap(10)
        .child(
          h_flex()
            .items_center()
            .gap(8)
            .child(icon("kanban", 16, t.accent))
            .child(div().text_size(14).font_bold().text_color(t.foreground).child("KANBAN BOARD"))
            .child(neoBadge(`${undoneAll.length} UNDONE`, t.blocked, "#0b0c12", { h: 19, px: 7, size: 9.5 }))
        )
        .child(
          h_flex()
            .gap(6)
            .child(
              neoButton("kb-add-note", "+ Raw Note", t, {
                h: 28,
                size: 10.5,
                onClick: () => openOverlay({ mod: "imdo-harness", kind: "dialog", modal: true, width: 0.84, height: 0.78, props: { role: "dialog", kind: "add_note" } }),
              })
            )
            .child(
              neoButton("kb-auto", "AUTO-ASSIGN", t, {
                solid: true,
                bg: t.solid,
                fg: t.solid_foreground,
                icon: "bolt",
                h: 28,
                size: 10.5,
                onClick: () => autoDispatchTasks(snapshot, merged),
              })
            )
        )
    )
    // Horizontal Kanban Columns
    .child(
      h_flex()
        .id("kanban-cols")
        .flex_1()
        .min_h(0)
        .gap(10)
        .overflow_x_scrollbar()
        .pb(4)
        .child(
          columnShell(
            "RAW NOTES",
            rawNotes.length,
            "#a78bfa",
            t,
            rawNotes.length === 0
              ? [div().text_size(10.5).text_color(t.dim).p(4).child("No raw notes yet.")]
              : rawNotes.map((n) =>
                  neoCard(t, { bg: t.canvas, pad: 8, gap: 5, radius: 10 })
                    .child(neoBadge(n.id, t.accent, "#0b0c12", { h: 16, px: 5, size: 8.5 }))
                    .child(div().text_size(11).font_semibold().text_color(t.foreground).child(n.title))
                    .child(
                      neoButton(`kb-disc-${n.id}`, "DISCUSS ->", t, {
                        h: 21,
                        size: 9,
                        onClick: () => triggerDiscussForNote(n, snapshot, merged),
                      })
                    )
                )
          )
        )
        .child(
          columnShell(
            "DISCUSS / PICK",
            discussItems.length,
            "#facc15",
            t,
            discussItems.length === 0
              ? [div().text_size(10.5).text_color(t.dim).p(4).child("No items awaiting options.")]
              : discussItems.map((it) =>
                  neoCard(t, { bg: t.canvas, borderColor: t.blocked, pad: 8, gap: 5, radius: 10 })
                    .child(neoBadge(it.id, t.blocked, "#0b0c12", { h: 16, px: 5, size: 8.5 }))
                    .child(div().text_size(11).font_semibold().text_color(t.foreground).child(it.topic || it.title))
                    .child(
                      h_flex()
                        .gap(4)
                        .when(it.kind === "note", (el) =>
                          el.child(
                            neoButton(`kb-retry-${it.id}`, "RETRY", t, {
                              solid: true,
                              bg: t.blocked,
                              fg: "#0b0c12",
                              icon: "refresh",
                              iconSize: 9,
                              h: 21,
                              size: 9,
                              onClick: () => triggerDiscussForNote(it, snapshot, merged),
                            }).flex_1()
                          )
                        )
                        .when(it.kind !== "note", (el) =>
                          el.child(
                            neoButton(`kb-pick-${it.id}`, "CHOOSE OPTIONS", t, {
                              solid: true,
                              bg: t.blocked,
                              fg: "#0b0c12",
                              h: 21,
                              size: 9,
                              onClick: () => switchCenterView("discuss-view"),
                            }).flex_1()
                          )
                        )
                    )
                )
          )
        )
        .child(
          columnShell(
            "TODO (A / B)",
            todoTasks.length + decidedDiscs.length,
            "#a78bfa",
            t,
            [
              ...decidedDiscs.map((d) =>
                neoCard(t, { bg: t.canvas, borderColor: t.done, pad: 8, gap: 5, radius: 10 })
                  .child(neoBadge(`${d.id} READY`, t.done, "#0b0c12", { h: 16, px: 5, size: 8 }))
                  .child(div().text_size(11).font_semibold().text_color(t.foreground).child(d.topic))
                  .child(
                    neoButton(`kb-imp-${d.id}`, "/improvements", t, {
                      h: 21,
                      size: 9,
                      onClick: () => triggerImprovementsForDiscussion(d, snapshot, merged),
                    })
                  )
              ),
              ...todoTasks.map((tk) => taskCard(tk, t, snapshot, merged)),
              ...(todoTasks.length + decidedDiscs.length === 0 ? [div().text_size(10.5).text_color(t.dim).p(4).child("Queue clear.")] : []),
            ]
          )
        )
        .child(
          columnShell(
            "IN PROGRESS",
            inProgressTasks.length,
            "#22d3ee",
            t,
            inProgressTasks.length === 0
              ? [div().text_size(10.5).text_color(t.dim).p(4).child("No running Track A/B tasks.")]
              : inProgressTasks.map((tk) => taskCard(tk, t, snapshot, merged))
          )
        )
        .child(
          columnShell(
            "VERIFY (C)",
            verifyTasks.length,
            "#fb7185",
            t,
            verifyTasks.length === 0
              ? [div().text_size(10.5).text_color(t.dim).p(4).child("Waiting for A & B.")]
              : verifyTasks.map((tk) => taskCard(tk, t, snapshot, merged))
          )
        )
        .child(
          columnShell(
            "DONE / DEPLOY",
            doneTasks.length,
            "#a3e635",
            t,
            [
              ...doneTasks.map((tk) => taskCard(tk, t, snapshot, merged)),
              ...(doneTasks.length > 0 && undoneAll.length === 0
                ? [
                    neoButton("kb-deploy-btn", "PUBLISH RELEASE", t, {
                      solid: true,
                      bg: t.done,
                      fg: "#0b0c12",
                      icon: "rocket",
                      h: 28,
                      size: 9.5,
                      onClick: () => triggerDeploy("minor", snapshot, merged),
                    }),
                  ]
                : []),
              ...(doneTasks.length === 0 ? [div().text_size(10.5).text_color(t.dim).p(4).child("Nothing done yet.")] : []),
            ]
          )
        )
    )
    // Undone Tasks Quick Strip
    .when(undoneAll.length > 0, (el) =>
      el.child(
        neoCard(t, { pad: 8, gap: 5, radius: 10 })
          .child(div().text_size(10).font_bold().text_color(t.muted).child(`UNDONE TASK LIST (${undoneAll.length})`))
          .child(
            h_flex()
              .gap(6)
              .overflow_x_scroll()
              .children(
                undoneAll.map((tk) =>
                  h_flex()
                    .px(8)
                    .h(24)
                    .gap(5)
                    .flex_none()
                    .items_center()
                    .rounded(7)
                    .bg(t.canvas)
                    .border_1()
                    .border_color(t.border)
                    .child(neoBadge(tk.id, tk.track === "A" ? "#22d3ee" : tk.track === "B" ? "#facc15" : "#fb7185", "#0b0c12", { h: 15, px: 4, size: 8 }))
                    .child(div().text_size(10.5).text_color(t.foreground).child(tk.title))
                )
              )
          )
      )
    );
}
