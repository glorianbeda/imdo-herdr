import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { openOverlay } from "herdr";
import { icon, neoCard, neoButton, neoBadge, statusMeta } from "./ui.js";
import { sendTaskToWorker, dismissTrackerTask, releaseWorkerTask, unlockTaskLock, autoDispatchTasks, switchCenterView, triggerDiscussForNote, triggerImprovementsForDiscussion, requestDeployConfirm, focusWorkerTerminal } from "./actions.js";

function columnShell(title, count, color, t, children) {
  return v_flex()
    .w(204)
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
  // Always route RESUME / SYNC back to the worker who ALREADY holds the claim or assignment (avoids fake Nanas vs Kael conflicts!).
  const ownerName = tk.claimWorker || tk.staleWorker || null;
  const matchWorker =
    (ownerName ? merged.find((w) => !w.unmanaged && w.name.toLowerCase() === String(ownerName).toLowerCase()) : null) ??
    merged.find((w) => !w.unmanaged && w.current_task === tk.id) ??
    merged.find((w) => !w.unmanaged && w.track === tk.track && w.status === "idle") ??
    merged.find((w) => !w.unmanaged && w.track === tk.track) ??
    merged[0];
  const uid = String(tk.key || tk.id).replace(/[^a-zA-Z0-9_-]/g, "_");
  const ownerIsIdle = Boolean(matchWorker && (matchWorker.status === "idle" || matchWorker.status === "done"));
  const hasLeftoverLock = Boolean(tk.locked && (tk.staleLock || tk.status === "blocked" || tk.status === "interrupted" || ownerIsIdle));
  const isFreshLock = Boolean(tk.locked && !hasLeftoverLock);
  const canResume = tk.status === "pending" || tk.status === "blocked" || tk.status === "interrupted" || hasLeftoverLock;
  const borderCol =
    tk.status === "blocked"
      ? t.blocked
      : tk.status === "interrupted" || tk.staleLock
        ? t.unknown
        : tk.status === "in_progress"
          ? t.working
          : t.border;

  return neoCard(t, { bg: t.canvas, borderColor: borderCol, pad: 8, gap: 5, radius: 10 })
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(4)
        .child(
          h_flex()
            .items_center()
            .gap(4)
            .flex_wrap()
            .child(neoBadge(tk.id, trackCol, "#0b0c12", { h: 16, px: 5, size: 8.5 }))
            .when(Boolean(tk.olderFolder && tk.folderName), (el) =>
              el.child(neoBadge(tk.folderName.replace("_improvements", ""), t.raised, t.blocked, { border: t.blocked, h: 15, px: 4, size: 7.5 }))
            )
            .when(Boolean(tk.sourceVerifierTask), (el) =>
              el.child(neoBadge(`FROM ${tk.sourceVerifierTask}`, t.raised, "#fb7185", { border: "#fb7185", h: 15, px: 4, size: 7.5 }))
            )
            .when(Boolean(tk.synthetic), (el) =>
              el.child(neoBadge(String(tk.source || "CLAIM").toUpperCase(), t.raised, t.unknown, { border: t.unknown, h: 15, px: 4, size: 7.5 }))
            )
        )
        .child(neoBadge(sm.label, sm.color, sm.ink, { h: 15, px: 4, size: 8 }))
    )
    .child(div().text_size(11).font_semibold().text_color(t.foreground).child(tk.title))
    .when(Boolean(tk.blockerReason), (el) =>
      el.child(
        div()
          .px(6)
          .py(4)
          .rounded(6)
          .bg(tk.status === "interrupted" || tk.staleLock ? "#33141c" : "#2e270c")
          .border_1()
          .border_color(tk.status === "interrupted" || tk.staleLock ? t.unknown : t.blocked)
          .text_size(9.5)
          .text_color(tk.status === "interrupted" || tk.staleLock ? t.unknown : t.blocked)
          .child(tk.blockerReason)
      )
    )
    .when(Boolean(tk.statusMismatch), (el) =>
      el.child(neoBadge("STATUS MISMATCH", t.unknown, "#0b0c12", { h: 14, px: 4, size: 7.5 }))
    )
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .pt(2)
        .child(div().text_size(9.5).text_color(t.dim).truncate().child(tk.claimWorker || (matchWorker ? matchWorker.name : tk.assignee)))
        .when(isFreshLock, (el) =>
          el.child(neoBadge("LOCKED", t.working, "#0b0c12", { h: 17, px: 6, size: 8 }))
        )
        .when(!isFreshLock && tk.synthetic && tk.source === "worker", (el) =>
          el.child(
            neoButton(`kb-release-${uid}`, "LEPAS", t, {
              solid: true,
              bg: t.blocked,
              fg: "#0b0c12",
              h: 20,
              px: 8,
              size: 8.5,
              tooltip: `Lepas status stuck ${tk.staleWorker || tk.assignee} dari ${tk.id} di workers.json`,
              onClick: () => releaseWorkerTask(tk.workerId || tk.staleWorker || tk.assignee, snapshot),
            })
          )
        )
        .when(!isFreshLock && tk.synthetic && tk.source === "tracker", (el) =>
          el.child(
            h_flex()
              .gap(4)
              .child(
                neoButton(`kb-dismiss-${uid}`, "TUTUP", t, {
                  h: 20,
                  px: 6,
                  size: 8.5,
                  tooltip: `Tandai baris ${tk.id} di Master Tracker sebagai ⚪ REMOVED (hapus dari daftar tugas hantu)`,
                  onClick: () => dismissTrackerTask(tk, snapshot),
                })
              )
              .when(Boolean(matchWorker), (r) =>
                r.child(
                  neoButton(`kb-sync-${uid}`, "SYNC", t, {
                    solid: true,
                    bg: t.blocked,
                    fg: "#0b0c12",
                    icon: "refresh",
                    iconSize: 9,
                    h: 20,
                    px: 6,
                    size: 8.5,
                    tooltip: `Minta worker cek apakah ${tk.id} sudah digantikan task lain & sinkronkan Master Tracker`,
                    onClick: () => sendTaskToWorker(matchWorker, tk, snapshot),
                  })
                )
              )
          )
        )
        .when(!isFreshLock && !(tk.synthetic && (tk.source === "tracker" || tk.source === "worker")) && tk.unreleasedClaim && tk.status === "in_progress", (el) =>
          el.child(
            neoButton(`kb-resume-${uid}`, "RESUME", t, {
              icon: "play",
              iconSize: 9,
              h: 20,
              px: 6,
              size: 8.5,
              onClick: () => matchWorker && sendTaskToWorker(matchWorker, tk, snapshot),
            })
          )
        )
        .when(!isFreshLock && !(tk.synthetic && (tk.source === "tracker" || tk.source === "worker")) && canResume && Boolean(matchWorker) && !(tk.unreleasedClaim && tk.status === "in_progress"), (el) =>
          el.child(
            h_flex()
              .gap(4)
              .when(hasLeftoverLock || ((tk.status === "blocked" || tk.status === "interrupted") && Boolean(tk.claimWorker || tk.staleWorker)), (r) =>
                r.child(
                  neoButton(`kb-drop-${uid}`, hasLeftoverLock && !(tk.claimWorker || tk.staleWorker) ? "UNLOCK" : "LEPAS", t, {
                    h: 20,
                    px: 6,
                    size: 8.5,
                    tooltip: hasLeftoverLock
                      ? `Hapus lock sisa ${tk.id}.lock & lepas claim agar bisa di-RESUME`
                      : `Lepas claim/assignment ${tk.claimWorker || tk.staleWorker} dari ${tk.id} agar bisa diambil worker lain`,
                    onClick: async () => {
                      if (hasLeftoverLock) await unlockTaskLock(tk, snapshot);
                      if (tk.claimWorker || tk.staleWorker) await releaseWorkerTask(tk.claimWorker || tk.staleWorker, snapshot, tk.id);
                    },
                  })
                )
              )
              .child(
                neoButton(`kb-run-${uid}`, tk.status === "pending" ? "RUN" : "RESUME", t, {
                  solid: tk.status === "interrupted" || hasLeftoverLock || tk.status === "blocked",
                  bg: tk.status === "interrupted" || tk.staleLock ? t.unknown : tk.status === "blocked" || hasLeftoverLock ? t.blocked : t.raised,
                  fg: tk.status === "pending" && !hasLeftoverLock ? t.foreground : "#0b0c12",
                  icon: "play",
                  iconSize: 9,
                  h: 20,
                  px: 6,
                  size: 8.5,
                  onClick: () => sendTaskToWorker(matchWorker, tk, snapshot, { unlockIfBlocked: hasLeftoverLock }),
                })
              )
          )
        )
    );
}

function untrackedSessionCard(w, t) {
  return neoCard(t, { bg: t.canvas, borderColor: t.working, pad: 8, gap: 5, radius: 10 })
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(4)
        .child(neoBadge("LIVE", t.working, "#0b0c12", { h: 16, px: 5, size: 8.5 }))
        .child(neoBadge("UNTRACKED", t.blocked, "#0b0c12", { h: 15, px: 4, size: 7.5 }))
    )
    .child(div().text_size(11).font_semibold().text_color(t.foreground).child(`${w.name} sedang aktif bekerja`))
    .child(div().text_size(9.5).text_color(t.muted).child(w.liveTitle || "Sesi manual di terminal tanpa task file/claim"))
    .child(
      h_flex()
        .justify_end()
        .pt(2)
        .child(
          neoButton(`kb-live-${w.id}`, "FOCUS", t, {
            h: 20,
            px: 7,
            size: 8.5,
            onClick: () => focusWorkerTerminal(w),
          })
        )
    );
}

export function renderKanbanView(view, t) {
  const snapshot = view.snapshot;
  const merged = view.mergedWorkers;
  const notes = snapshot?.notes ?? [];
  const discs = snapshot?.discussions ?? [];
  const tasks = snapshot?.tasks ?? [];
  const scanOffline = Boolean(snapshot?.scanOffline);
  const unreleasedClaims = snapshot?.unreleasedClaims ?? [];
  const untrackedWorkers = merged.filter((w) => !w.unmanaged && w.liveWorkingUntracked);

  const rawNotes = notes.filter((n) => n.status === "raw");
  const discussItems = [
    ...discs.filter((d) => d.status === "awaiting_user").map((d) => ({ kind: "disc", ...d })),
    ...notes.filter((n) => n.status === "discussing").map((n) => ({ kind: "note", ...n })),
  ];
  const todoTasks = tasks.filter((tk) => tk.track !== "C" && tk.status === "pending");
  const decidedDiscs = discs.filter((d) => d.status === "decided");
  // Separate active IN PROGRESS vs BLOCKED / RETRY (across ALL tracks A/B/C!) so cards never pile up or duplicate!
  const isBlockedOrStale = (tk) => tk.status === "blocked" || tk.status === "interrupted" || Boolean(tk.staleLock);
  const blockedTasks = tasks.filter((tk) => tk.status !== "completed" && tk.status !== "removed" && isBlockedOrStale(tk));
  const inProgressTasks = tasks.filter((tk) => tk.track !== "C" && tk.status === "in_progress" && !isBlockedOrStale(tk));
  const verifyTasks = tasks.filter((tk) => tk.track === "C" && tk.status !== "completed" && tk.status !== "removed" && !isBlockedOrStale(tk));
  const doneTasks = tasks.filter((tk) => tk.status === "completed");
  const undoneAll = tasks.filter((tk) => tk.status !== "completed" && tk.status !== "removed");
  const blockedOrStaleCount = blockedTasks.length;
  const canPublish = doneTasks.length > 0 && undoneAll.length === 0 && !scanOffline && unreleasedClaims.length === 0;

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
            .flex_wrap()
            .child(icon("kanban", 16, t.accent))
            .child(div().text_size(14).font_bold().text_color(t.foreground).child("KANBAN BOARD"))
            .child(neoBadge(`${undoneAll.length} UNDONE`, t.blocked, "#0b0c12", { h: 19, px: 7, size: 9.5 }))
            .when(blockedOrStaleCount > 0, (el) =>
              el.child(neoBadge(`${blockedOrStaleCount} BLOCKED/STALE`, t.unknown, "#0b0c12", { h: 19, px: 7, size: 9 }))
            )
            .when(scanOffline, (el) =>
              el.child(neoBadge("OFFLINE CACHE", t.unknown, "#0b0c12", { h: 19, px: 7, size: 9 }))
            )
        )
        .child(
          h_flex()
            .gap(6)
            .child(
              neoButton("kb-refresh", "", t, {
                icon: "refresh",
                h: 28,
                px: 8,
                tooltip: "Scan ulang tasks, locks & claims",
                onClick: (_e, cx) => view.reload(cx, { force: true }),
              })
            )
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
    .when(scanOffline, (el) =>
      el.child(
        h_flex()
          .flex_none()
          .px(10)
          .py(7)
          .rounded(9)
          .bg("#33141c")
          .border_1()
          .border_color(t.unknown)
          .items_center()
          .justify_between()
          .gap(8)
          .child(
            div()
              .flex_1()
              .min_w_0()
              .text_size(10.5)
              .text_color(t.unknown)
              .child(`Koneksi ke project terputus (${snapshot?.scanError || "offline"}) — menampilkan cache task terakhir agar status tidak hilang. Jangan release sebelum sinkron!`)
          )
          .child(
            neoButton("kb-retry-scan", "RETRY", t, {
              solid: true,
              bg: t.unknown,
              fg: "#0b0c12",
              h: 22,
              px: 8,
              size: 9,
              onClick: (_e, cx) => view.reload(cx, { force: true }),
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
            inProgressTasks.length + untrackedWorkers.length,
            "#22d3ee",
            t,
            inProgressTasks.length + untrackedWorkers.length === 0
              ? [div().text_size(10.5).text_color(t.dim).p(4).child("No running Track A/B tasks.")]
              : [
                  ...inProgressTasks.map((tk) => taskCard(tk, t, snapshot, merged)),
                  ...untrackedWorkers.map((w) => untrackedSessionCard(w, t)),
                ]
          )
        )
        .child(
          columnShell(
            "BLOCKED / RETRY",
            blockedTasks.length,
            "#facc15",
            t,
            blockedTasks.length === 0
              ? [div().text_size(10.5).text_color(t.dim).p(4).child("No blocked or stale tasks.")]
              : blockedTasks.map((tk) => taskCard(tk, t, snapshot, merged))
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
              ...(canPublish
                ? [
                    neoButton("kb-deploy-btn", "PUBLISH RELEASE", t, {
                      solid: true,
                      bg: t.done,
                      fg: "#0b0c12",
                      icon: "rocket",
                      h: 28,
                      size: 9.5,
                      onClick: () => requestDeployConfirm("minor", snapshot),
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
                undoneAll.map((tk) => {
                  const sm = statusMeta(tk.status, t);
                  return h_flex()
                    .px(8)
                    .h(24)
                    .gap(5)
                    .flex_none()
                    .items_center()
                    .rounded(7)
                    .bg(t.canvas)
                    .border_1()
                    .border_color(tk.status === "blocked" ? t.blocked : tk.status === "interrupted" ? t.unknown : t.border)
                    .child(neoBadge(tk.id, tk.track === "A" ? "#22d3ee" : tk.track === "B" ? "#facc15" : "#fb7185", "#0b0c12", { h: 15, px: 4, size: 8 }))
                    .when(tk.status !== "pending", (b) => b.child(neoBadge(sm.label, sm.color, sm.ink, { h: 14, px: 4, size: 7.5 })))
                    .child(div().text_size(10.5).text_color(t.foreground).child(tk.title));
                })
              )
          )
      )
    );
}
