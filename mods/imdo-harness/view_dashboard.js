import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { openOverlay } from "herdr";
import { icon, neoCard, neoButton, neoBadge, neoBar, statusMeta, formatResetCountdown, quotaColor, shortTime } from "./ui.js";
import { getQuota, refreshQuota, getModelConfig, shortModelLabel } from "./quota.js";
import { autoDispatchTasks, sendTaskToWorker, releaseWorkerTask, switchCenterView, requestDeployConfirm, resolveDeployEnvs, updateDeployCfg, focusWorkerTerminal, discussConflict, resolveConflict, triggerDiscussForNote, RUN_MODE_KEY, getRunMode, getRetryQueue, retryQueuedTasks, clearRetryQueue } from "./actions.js";
import { machineAlias } from "./state.js";
import { setShared } from "herdr";

export function renderDashboard(view, t) {
  const snapshot = view.snapshot;
  const activeMachine = snapshot?.info?.machine ?? null;
  const merged = view.mergedWorkers.filter((w) => (w.machine ?? null) === activeMachine);
  const tasks = snapshot?.tasks ?? [];
  const pendingTasks = tasks.filter((tk) => tk.status !== "completed" && tk.status !== "removed");
  const completedTasks = tasks.filter((tk) => tk.status === "completed");
  const notes = snapshot?.notes ?? [];
  const activeNotes = notes.filter((n) => n.status === "raw" || n.status === "discussing");
  const awaitingDiscs = (snapshot?.discussions ?? []).filter((d) => d.status === "awaiting_user");
  const decidedDiscs = (snapshot?.discussions ?? []).filter((d) => d.status === "decided");
  const q = getQuota(activeMachine);
  const buckets = q.buckets ?? [];
  const configuredCount = (snapshot?.workers ?? []).length;
  const curVersion = snapshot?.state?.current_version ?? "v0.1.0";
  const unreleasedClaims = snapshot?.unreleasedClaims ?? [];
  const scanOffline = Boolean(snapshot?.scanOffline);
  const allTasksDone = !scanOffline && tasks.length > 0 && pendingTasks.length === 0 && unreleasedClaims.length === 0;

  return v_flex()
    .size_full()
    .min_h(0)
    .bg(t.chrome)
    .p(10)
    .gap(10)
    // Header
    .child(
      h_flex()
        .h(32)
        .flex_none()
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .items_center()
            .gap(7)
            .child(div().size(10).rounded(3).bg(t.solid).border_1().border_color("#05060a"))
            .child(div().text_size(12.5).font_bold().text_color(t.foreground).child("DASHBOARD"))
        )
        .child(
          neoButton("dash-refresh", "", t, {
            icon: "refresh",
            h: 26,
            px: 7,
            tooltip: "Refresh quota & workspace state",
            onClick: (_e, cx) => {
              view.reload(cx, { force: true });
              refreshQuota({ force: true, machine: activeMachine });
            },
          })
        )
    )
    // Scrollable Cards
    .child(
      v_flex()
        .id("dash-scroll")
        .flex_1()
        .min_h(0)
        .gap(10)
        .overflow_y_scrollbar()
        .pr(2)
        // 1) ANTIGRAVITY LIVE QUOTA CARD
        .child(
          neoCard(t, { borderColor: t.accent, pad: 11, gap: 8 })
            .child(
              h_flex()
                .items_center()
                .justify_between()
                .child(
                  h_flex()
                    .items_center()
                    .gap(6)
                    .child(icon("gauge", 14, t.accent))
                    .child(div().text_size(11).font_bold().text_color(t.foreground).child("ANTIGRAVITY QUOTA"))
                )
                .child(
                  neoBadge(
                    q.loading ? "SYNC..." : q.updatedAt ? shortTime(q.updatedAt) : "LIVE",
                    t.raised,
                    q.loading ? t.working : t.muted,
                    { border: t.border, h: 17, px: 5, size: 8.5 }
                  )
                )
            )
            .child(
              h_flex()
                .px(7)
                .py(4)
                .rounded(7)
                .bg(t.canvas)
                .border_1()
                .border_color(t.border)
                .items_center()
                .justify_between()
                .gap(6)
                .child(
                  h_flex()
                    .items_center()
                    .gap(6)
                    .min_w_0()
                    .flex_1()
                    .child(div().text_size(9).font_bold().text_color(t.dim).flex_none().child(activeMachine ? machineAlias(activeMachine) : "LOCAL"))
                    .child(div().text_size(10).font_bold().text_color(q.accountEmail ? t.accent : t.dim).truncate().child(q.accountEmail || "Not signed in"))
                )
                .child(
                  neoButton("dash-account-btn", "AKUN", t, {
                    h: 20,
                    px: 7,
                    size: 8.5,
                    tooltip: "Login / Logout / Ganti Akun Antigravity & restart semua terminal",
                    onClick: () =>
                      openOverlay({
                        mod: "imdo-harness",
                        kind: "dialog",
                        width: 470,
                        height: 410,
                        props: { role: "dialog", kind: "account" },
                      }),
                  })
                )
            )
            .when(buckets.length === 0, (el) =>
              el.child(
                div()
                  .text_size(10.5)
                  .text_color(q.error ? t.unknown : t.dim)
                  .child(q.error ? `Error: ${q.error}` : q.loading ? "Fetching quota from agy usage..." : "Click refresh to fetch live quota.")
              )
            )
            .children(
              buckets.map((b) => {
                const pct = b.pct ?? 0;
                const col = quotaColor(pct, t);
                const label = b.window === "weekly" ? "Weekly Limit" : b.window === "5h" ? "5-Hour Limit" : b.name;
                return v_flex()
                  .gap(4)
                  .child(
                    h_flex()
                      .items_center()
                      .justify_between()
                      .child(div().text_size(10.5).font_semibold().text_color(t.muted).child(label))
                      .child(
                        h_flex()
                          .items_center()
                          .gap(6)
                          .child(div().text_size(9.5).text_color(t.dim).child(formatResetCountdown(b.resetTime)))
                          .child(div().text_size(12.5).font_bold().text_color(col).child(`${pct.toFixed(pct % 1 === 0 ? 0 : 1)}%`))
                      )
                  )
                  .child(neoBar(pct, col, t, 10));
              })
            )
            .when(Boolean(q.groupName) && buckets.length > 0, (el) =>
              el.child(div().text_size(9.5).text_color(t.dim).truncate().child(q.groupDesc || q.groupName))
            )
            // Retry Queue strip when tasks are waiting for quota refill
            .when(getRetryQueue().length > 0, (el) => {
              const rq = getRetryQueue().filter((x) => (x.machine ?? "local") === (activeMachine ?? "local"));
              if (rq.length === 0) return el;
              return el.child(
                v_flex()
                  .p(7)
                  .gap(5)
                  .rounded(8)
                  .bg("#2a240e")
                  .border_1()
                  .border_color(t.blocked)
                  .child(
                    h_flex()
                      .items_center()
                      .justify_between()
                      .child(div().text_size(9.5).font_bold().text_color(t.blocked).child(`RETRY QUEUE (${rq.length})`))
                      .child(
                        h_flex()
                          .gap(4)
                          .child(
                            neoButton("rq-retry-now", "RETRY NOW", t, {
                              solid: true,
                              bg: t.blocked,
                              fg: "#0b0c12",
                              h: 19,
                              px: 6,
                              size: 8,
                              onClick: () => retryQueuedTasks(snapshot, merged),
                            })
                          )
                          .child(
                            neoButton("rq-clear", "x", t, {
                              h: 19,
                              px: 5,
                              size: 8,
                              onClick: () => clearRetryQueue(),
                            })
                          )
                      )
                  )
                  .children(
                    rq.slice(0, 3).map((item) =>
                      div()
                        .text_size(9)
                        .text_color(t.muted)
                        .truncate()
                        .child(`${item.taskId}: ${item.title}${item.resetTime ? ` · reset ${formatResetCountdown(item.resetTime)}` : ""}`)
                    )
                  )
              );
            })
        )
        // 1.5) MODEL ROUTING CARD (switch model per workflow stage)
        .child(
          (() => {
            const mcfg = getModelConfig();
            const chips = [
              { scope: "discuss", label: "DISCUSS", col: "#a78bfa" },
              { scope: "A", label: "TRACK A", col: "#22d3ee" },
              { scope: "B", label: "TRACK B", col: "#facc15" },
              { scope: "C", label: "TRACK C", col: "#fb7185" },
              { scope: "deploy", label: "DEPLOY", col: "#a3e635" },
            ];
            return neoCard(t, { pad: 10, gap: 6 })
              .child(
                h_flex()
                  .items_center()
                  .justify_between()
                  .child(
                    h_flex()
                      .items_center()
                      .gap(6)
                      .child(icon("cpu", 13, t.accent))
                      .child(div().text_size(10.5).font_bold().text_color(t.foreground).child("MODEL ROUTING"))
                  )
                  .child(
                    h_flex()
                      .gap(4)
                      .child(
                        neoButton("dash-runmode-btn", getRunMode() === "headless" ? "BG (-p)" : "REUSE TAB", t, {
                          solid: true,
                          bg: getRunMode() === "headless" ? t.blocked : t.done,
                          fg: "#0b0c12",
                          h: 21,
                          px: 6,
                          size: 8.5,
                          tooltip: "REUSE TAB: pakai ulang 1 tab per worker (hemat RAM). BG (-p): jalankan /discuss & /deploy di background tanpa buka tab.",
                          onClick: () => setShared(RUN_MODE_KEY, getRunMode() === "headless" ? "reuse" : "headless"),
                        })
                      )
                      .child(
                        neoButton("dash-pick-default-model", shortModelLabel(mcfg.default), t, {
                          h: 21,
                          px: 7,
                          size: 9,
                          onClick: () =>
                            openOverlay({ mod: "imdo-harness", kind: "dialog", width: 470, height: 470, props: { role: "dialog", kind: "pick_model", scope: "default" } }),
                        })
                      )
                  )
              )
              .child(
                v_flex()
                  .gap(4)
                  .children(
                    chips.map((c) =>
                      h_flex()
                        .id(`dash-mchip-${c.scope}`)
                        .px(7)
                        .py(4)
                        .rounded(7)
                        .bg(t.canvas)
                        .border_1()
                        .border_color(t.border)
                        .items_center()
                        .justify_between()
                        .cursor_pointer()
                        .hover((s) => s.bg(t.hover))
                        .on_click(() =>
                          openOverlay({ mod: "imdo-harness", kind: "dialog", width: 470, height: 470, props: { role: "dialog", kind: "pick_model", scope: c.scope } })
                        )
                        .child(neoBadge(c.label, c.col, "#0b0c12", { h: 16, px: 5, size: 8 }))
                        .child(div().text_size(10).font_semibold().text_color(t.foreground).child(shortModelLabel(mcfg[c.scope])))
                    )
                  )
              );
          })()
        )
        // 2) WORKERS ROSTER & AUTO-ASSIGN
        .child(
          neoCard(t, { pad: 11, gap: 7 })
            .child(
              h_flex()
                .items_center()
                .justify_between()
                .child(
                  h_flex()
                    .items_center()
                    .gap(6)
                    .child(icon("workers", 13, t.working))
                    .child(div().text_size(11).font_bold().text_color(t.foreground).child(`WORKERS (${configuredCount})`))
                )
                .child(
                  h_flex()
                    .gap(4)
                    .child(
                      neoButton("dash-add-worker", "+ Add", t, {
                        h: 22,
                        px: 7,
                        size: 9.5,
                        onClick: () => openOverlay({ mod: "imdo-harness", kind: "dialog", width: 380, height: 300, props: { role: "dialog", kind: "add_worker" } }),
                      })
                    )
                )
            )
            .children(
              merged.map((w) => {
                const sm = statusMeta(w.status, t);
                return h_flex()
                  .id(`dash-w-${w.id}`)
                  .px(7)
                  .py(5)
                  .rounded(8)
                  .bg(t.canvas)
                  .border_1()
                  .border_color(t.border)
                  .items_center()
                  .justify_between()
                  .gap(6)
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover))
                  .on_click(() => focusWorkerTerminal(w))
                  .child(
                    h_flex()
                      .items_center()
                      .gap(6)
                      .min_w_0()
                      .flex_1()
                      .child(div().size(8).rounded_full().flex_none().bg(w.color || sm.color))
                      .child(
                        v_flex()
                          .min_w_0()
                          .child(div().text_size(11).font_bold().text_color(t.foreground).truncate().child(w.name))
                          .child(div().text_size(9.5).text_color(t.dim).truncate().child(w.liveTitle || w.label))
                      )
                  )
                  .child(
                    h_flex()
                      .gap(4)
                      .items_center()
                      .flex_none()
                      .when(!w.unmanaged && Boolean(w.current_task), (el) =>
                        el.child(
                          neoButton(`dash-rel-${w.id}`, "LEPAS", t, {
                            h: 18,
                            px: 5,
                            size: 7.5,
                            tooltip: `Lepas assignment ${w.current_task} dari ${w.name}`,
                            onClick: (_e, cx) => {
                              cx.stop_propagation();
                              releaseWorkerTask(w.id, snapshot);
                            },
                          })
                        )
                      )
                      .when(!w.unmanaged, (el) =>
                        el.child(
                          neoButton(`dash-edit-${w.id}`, "EDIT", t, {
                            h: 18,
                            px: 5,
                            size: 7.5,
                            tooltip: `Ubah nama, role, atau track ${w.name}`,
                            onClick: (_e, cx) => {
                              cx.stop_propagation();
                              openOverlay({
                                mod: "imdo-harness",
                                kind: "dialog",
                                width: 410,
                                height: 340,
                                props: { role: "dialog", kind: "edit_worker", worker: w },
                              });
                            },
                          })
                        )
                      )
                      .child(neoBadge(sm.label, sm.color, sm.ink, { h: 16, px: 4, size: 8 }))
                  );
              })
            )
            .child(
              h_flex()
                .gap(6)
                .pt(2)
                .child(
                  neoButton("dash-auto-assign", "AUTO-ASSIGN TASKS", t, {
                    solid: true,
                    bg: t.working,
                    fg: "#0b0c12",
                    icon: "bolt",
                    h: 28,
                    size: 10,
                    onClick: () => autoDispatchTasks(snapshot, merged),
                  }).flex_1()
                )
                .child(
                  neoButton("dash-open-flow", "FLOW", t, {
                    icon: "flow",
                    h: 28,
                    px: 9,
                    size: 10,
                    onClick: () => switchCenterView("flow-view"),
                  })
                )
            )
        )
        // 2.5) WORKER CONFLICTS & FILE LOCKS GUARD
        .child(
          (() => {
            const openConflicts = (snapshot?.conflicts ?? []).filter((c) => c.status === "open" || c.status === "waiting");
            const activeClaims = (snapshot?.claims ?? []).filter((c) => c.status !== "released");
            if (openConflicts.length === 0) {
              return h_flex()
                .px(10)
                .py(7)
                .rounded(10)
                .bg(t.surface)
                .border_2()
                .border_color(t.border)
                .items_center()
                .justify_between()
                .child(
                  h_flex()
                    .items_center()
                    .gap(6)
                    .child(div().size(7).rounded_full().bg(t.done))
                    .child(div().text_size(10).font_bold().text_color(t.muted).child("LOCK GUARD: NO CONFLICTS"))
                )
                .child(neoBadge(`${activeClaims.length} LOCKS`, t.raised, t.dim, { border: t.border, h: 16, px: 5, size: 8 }));
            }
            return neoCard(t, { borderColor: t.unknown, pad: 10, gap: 7 })
              .child(
                h_flex()
                  .items_center()
                  .justify_between()
                  .child(div().text_size(10.5).font_bold().text_color(t.unknown).child(`CONFLICTS (${openConflicts.length})`))
                  .child(neoBadge("LOCKED", t.unknown, "#0b0c12", { h: 16, px: 5, size: 8 }))
              )
              .children(
                openConflicts.slice(0, 3).map((cf) =>
                  v_flex()
                    .p(8)
                    .gap(5)
                    .rounded(8)
                    .bg("#2b131b")
                    .border_1()
                    .border_color(t.unknown)
                    .child(
                      h_flex()
                        .items_center()
                        .justify_between()
                        .gap(5)
                        .child(div().text_size(10.5).font_bold().text_color(t.foreground).truncate().child(`${cf.id} · ${cf.target}`))
                        .child(neoBadge(cf.status === "waiting" ? "WAIT" : "OPEN", cf.status === "waiting" ? t.blocked : t.unknown, "#0b0c12", { h: 15, px: 4, size: 8 }))
                    )
                    .child(div().text_size(9.5).text_color(t.muted).child(cf.summary))
                    .child(
                      h_flex()
                        .gap(4)
                        .child(
                          neoButton(`cf-disc-${cf.id}`, "DISCUSS FIX", t, {
                            solid: true,
                            bg: t.blocked,
                            fg: "#0b0c12",
                            h: 22,
                            px: 7,
                            size: 8.5,
                            onClick: () => discussConflict(cf, snapshot, merged),
                          }).flex_1()
                        )
                        .when(!cf.auto, (el) =>
                          el
                            .child(
                              neoButton(`cf-wait-${cf.id}`, "WAIT", t, {
                                h: 22,
                                px: 7,
                                size: 8.5,
                                onClick: () => resolveConflict(cf.id, "waiting", snapshot),
                              })
                            )
                            .child(
                              neoButton(`cf-res-${cf.id}`, "OK", t, {
                                h: 22,
                                px: 7,
                                size: 8.5,
                                onClick: () => resolveConflict(cf.id, "resolved", snapshot),
                              })
                            )
                        )
                    )
                )
              );
          })()
        )
        // 3) PENDING TASKS QUEUE
        .child(
          neoCard(t, { pad: 11, gap: 7 })
            .child(
              h_flex()
                .items_center()
                .justify_between()
                .child(
                  h_flex()
                    .items_center()
                    .gap(6)
                    .child(icon("kanban", 13, t.blocked))
                    .child(div().text_size(11).font_bold().text_color(t.foreground).child(`PENDING TASKS (${pendingTasks.length})`))
                )
                .child(
                  neoButton("dash-open-kanban", "Board", t, {
                    h: 22,
                    px: 7,
                    size: 9.5,
                    onClick: () => switchCenterView("kanban-view"),
                  })
                )
            )
            .when(tasks.length > 0, (el) => {
              const pct = Math.round((completedTasks.length / tasks.length) * 100);
              return el.child(
                v_flex()
                  .gap(3)
                  .child(
                    h_flex()
                      .justify_between()
                      .child(div().text_size(9.5).text_color(t.muted).child(`${completedTasks.length}/${tasks.length} completed`))
                      .child(div().text_size(9.5).font_bold().text_color(t.done).child(`${pct}%`))
                  )
                  .child(neoBar(pct, t.done, t, 7))
              );
            })
            .when(scanOffline, (el) =>
              el.child(
                div()
                  .px(7)
                  .py(4)
                  .rounded(7)
                  .bg("#33141c")
                  .border_1()
                  .border_color(t.unknown)
                  .text_size(9.5)
                  .text_color(t.unknown)
                  .child("OFFLINE CACHE: Koneksi terputus — daftar task dipertahankan dari cache.")
              )
            )
            .when(pendingTasks.length === 0 && !scanOffline, (el) =>
              el.child(div().text_size(10.5).text_color(t.dim).child("No active tasks in docs/improvements/. Run /improvements after choosing options."))
            )
            .when(pendingTasks.length === 0 && scanOffline, (el) =>
              el.child(div().text_size(10.5).text_color(t.unknown).child("Tidak bisa memastikan task kosong saat koneksi terputus."))
            )
            .children(
              pendingTasks.slice(0, 6).map((tk) => {
                const sm = statusMeta(tk.status, t);
                const uid = String(tk.key || tk.id).replace(/[^a-zA-Z0-9_-]/g, "_");
                const ownerName = tk.claimWorker || tk.staleWorker || null;
                const worker =
                  (ownerName ? merged.find((w) => !w.unmanaged && w.name.toLowerCase() === String(ownerName).toLowerCase()) : null) ??
                  merged.find((w) => !w.unmanaged && w.current_task === tk.id) ??
                  merged.find((w) => !w.unmanaged && w.track === tk.track && w.status === "idle") ??
                  merged.find((w) => !w.unmanaged && w.track === tk.track) ??
                  merged[0];
                return h_flex()
                  .px(7)
                  .py(5)
                  .rounded(8)
                  .bg(t.canvas)
                  .border_1()
                  .border_color(tk.status === "blocked" ? t.blocked : tk.status === "interrupted" ? t.unknown : t.border)
                  .items_center()
                  .justify_between()
                  .gap(6)
                  .child(
                    h_flex()
                      .items_center()
                      .gap(6)
                      .min_w_0()
                      .flex_1()
                      .child(neoBadge(tk.id, sm.color, sm.ink, { h: 16, px: 4, size: 8.5 }))
                      .child(
                        v_flex()
                          .min_w_0()
                          .flex_1()
                          .child(div().text_size(10.5).text_color(t.foreground).truncate().child(tk.title))
                          .when(Boolean(tk.blockerReason), (b) =>
                            b.child(div().text_size(8.5).text_color(tk.status === "interrupted" ? t.unknown : t.blocked).truncate().child(tk.blockerReason))
                          )
                      )
                  )
                  .child(
                    neoButton(`dash-run-${uid}`, "", t, {
                      icon: "play",
                      iconSize: 10,
                      h: 22,
                      px: 6,
                      tooltip: worker ? `${tk.status === "pending" ? "Assign" : "Resume"} on ${worker.name}` : "Run task",
                      onClick: () => worker && sendTaskToWorker(worker, tk, snapshot),
                    })
                  );
              })
            )
        )
        // 4) NOTES NEEDING DISCUSSION
        .child(
          neoCard(t, { pad: 11, gap: 7, borderColor: awaitingDiscs.length > 0 ? t.blocked : t.border })
            .child(
              h_flex()
                .items_center()
                .justify_between()
                .child(
                  h_flex()
                    .items_center()
                    .gap(6)
                    .child(icon("notes", 13, t.blocked))
                    .child(div().text_size(11).font_bold().text_color(t.foreground).child(`NOTES & DISCUSS (${activeNotes.length + awaitingDiscs.length})`))
                )
                .child(
                  neoButton("dash-add-note", "+ Note", t, {
                    h: 22,
                    px: 7,
                    size: 9.5,
                    onClick: () => openOverlay({ mod: "imdo-harness", kind: "dialog", modal: true, width: 0.84, height: 0.78, props: { role: "dialog", kind: "add_note" } }),
                  })
                )
            )
            .when(activeNotes.length === 0 && awaitingDiscs.length === 0 && decidedDiscs.length === 0, (el) =>
              el.child(div().text_size(10.5).text_color(t.dim).child("Drop raw notes here, process with /discuss, and pick A/B/C options."))
            )
            .children(
              awaitingDiscs.slice(0, 3).map((d) =>
                h_flex()
                  .id(`dash-disc-${d.id}`)
                  .px(7)
                  .py(5)
                  .rounded(8)
                  .bg("#2a240e")
                  .border_1()
                  .border_color(t.blocked)
                  .items_center()
                  .justify_between()
                  .cursor_pointer()
                  .on_click(() => switchCenterView("discuss-view"))
                  .child(div().text_size(10.5).font_bold().text_color(t.blocked).truncate().child(`${d.id}: ${d.topic}`))
                  .child(neoBadge("PICK", t.blocked, "#0b0c12", { h: 16, px: 5, size: 8 }))
              )
            )
            .children(
              activeNotes.slice(0, 3).map((n) =>
                h_flex()
                  .id(`dash-note-${n.id}`)
                  .px(7)
                  .py(5)
                  .rounded(8)
                  .bg(t.canvas)
                  .border_1()
                  .border_color(t.border)
                  .items_center()
                  .justify_between()
                  .gap(6)
                  .cursor_pointer()
                  .on_click(() => switchCenterView("discuss-view"))
                  .child(div().text_size(10.5).text_color(t.foreground).truncate().flex_1().min_w_0().child(`${n.id}: ${n.title}`))
                  .child(
                    h_flex()
                      .gap(4)
                      .flex_none()
                      .items_center()
                      .when(n.status === "discussing", (el) =>
                        el.child(
                          neoButton(`dash-retry-${n.id}`, "", t, {
                            icon: "refresh",
                            iconSize: 10,
                            h: 18,
                            px: 5,
                            tooltip: `Retry /discuss ${n.id}`,
                            onClick: (_e, cx) => {
                              cx.stop_propagation();
                              triggerDiscussForNote(n, snapshot, merged);
                            },
                          })
                        )
                      )
                      .child(neoBadge(n.status.toUpperCase(), n.status === "discussing" ? t.blocked : t.accent, "#0b0c12", { h: 16, px: 4, size: 8 }))
                  )
              )
            )
            .child(
              neoButton("dash-open-discuss", "OPEN NOTES & OPTIONS", t, {
                h: 26,
                size: 10,
                onClick: () => switchCenterView("discuss-view"),
              })
            )
        )
        // 5) DEPLOYER / RELEASE CONTROL (2-axis: Environment × Bump)
        .child(
          (() => {
            const envCfg = resolveDeployEnvs(snapshot);
            const selEnv = envCfg.selectedEnv;
            const envLabels = { dev: "DEV", prod: "PROD", none: "NO DEPLOY" };
            const envColors = { dev: t.working, prod: t.unknown, none: t.muted };
            const envBorder = selEnv === "prod" ? t.unknown : allTasksDone ? t.done : t.border;
            const targetHint =
              selEnv === "dev"
                ? `DEV (${envCfg.devCmd}) · aman / -dev suffix`
                : selEnv === "prod"
                  ? `PROD (${envCfg.prodCmd}) · tag resmi vX.Y`
                  : "NO DEPLOY · hanya changelog & versi";
            const bumpHint =
              selEnv === "dev"
                ? " (DEV: prerelease -dev)"
                : selEnv === "prod"
                  ? " (PROD: resmi)"
                  : "";
            return neoCard(t, { pad: 11, gap: 8, borderColor: envBorder })
              .child(
                h_flex()
                  .items_center()
                  .justify_between()
                  .gap(6)
                  .child(
                    h_flex()
                      .items_center()
                      .gap(6)
                      .child(icon("rocket", 13, selEnv === "prod" ? t.unknown : t.done))
                      .child(div().text_size(11).font_bold().text_color(t.foreground).child("DEPLOYER"))
                  )
                  .child(
                    h_flex()
                      .items_center()
                      .gap(4)
                      .child(neoBadge(curVersion, t.done, "#0b0c12", { h: 18, px: 6, size: 9 }))
                      .child(
                        neoButton("dep-cfg", "CFG", t, {
                          h: 18,
                          px: 5,
                          size: 8,
                          tooltip: "Atur environment VPS project ini (Auto / Dev Only / Prod Only / Both) & command deploy",
                          onClick: () =>
                            openOverlay({
                              mod: "imdo-harness",
                              kind: "dialog",
                              width: 440,
                              height: 390,
                              props: {
                                role: "dialog",
                                kind: "deploy_cfg",
                                deployCfg: envCfg,
                                detected: snapshot?.deployEnvs ?? null,
                                info: snapshot?.info ?? null,
                              },
                            }),
                        })
                      )
                  )
              )
              .child(
                div()
                  .text_size(9.5)
                  .text_color(scanOffline || pendingTasks.length > 0 || unreleasedClaims.length > 0 ? t.blocked : selEnv === "prod" ? t.unknown : allTasksDone ? t.done : t.muted)
                  .truncate()
                  .child(
                    scanOffline
                      ? "Terkunci: koneksi offline (status task belum tersinkron)"
                      : pendingTasks.length > 0
                        ? `Belum siap: ${pendingTasks.length} task belum selesai`
                        : unreleasedClaims.length > 0
                          ? `Belum siap: ${unreleasedClaims.length} claim masih aktif`
                          : targetHint
                  )
              )
              // Row 1: Target Environment (auto-adapts to dev_only / prod_only / both)
              .child(
                h_flex()
                  .gap(4)
                  .children(
                    envCfg.available.map((env) => {
                      const active = selEnv === env;
                      const col = envColors[env];
                      return div()
                        .id(`dep-env-${env}`)
                        .flex_1()
                        .h(24)
                        .rounded(7)
                        .flex()
                        .items_center()
                        .justify_center()
                        .bg(active ? col : t.canvas)
                        .border_2()
                        .border_color(active ? "#05060a" : t.border)
                        .text_size(8.5)
                        .font_bold()
                        .text_color(active ? "#0b0c12" : t.muted)
                        .cursor_pointer()
                        .hover((s) => s.bg(active ? col : t.hover))
                        .on_click(() => updateDeployCfg(snapshot, { selectedEnv: env }))
                        .child(envLabels[env]);
                    })
                  )
              )
              // Row 2: Release Bump (orthogonal to target environment!)
              .child(
                h_flex()
                  .gap(5)
                  .child(
                    neoButton("dep-prep", selEnv === "dev" ? "NO BUMP" : "/release", t, {
                      solid: selEnv === "dev",
                      bg: selEnv === "dev" ? t.done : t.raised,
                      fg: selEnv === "dev" ? "#0b0c12" : t.foreground,
                      h: 27,
                      size: 9,
                      tooltip: `Prepare release tanpa bump versi${selEnv === "dev" ? " — paling aman untuk DEV" : ""}`,
                      onClick: () => requestDeployConfirm("prepare", snapshot, selEnv),
                    }).flex_1()
                  )
                  .child(
                    neoButton("dep-minor", selEnv === "dev" ? "MIN -dev" : "MINOR +1", t, {
                      solid: selEnv !== "dev",
                      bg: selEnv === "dev" ? t.raised : t.done,
                      fg: selEnv === "dev" ? t.foreground : "#0b0c12",
                      h: 27,
                      size: 9,
                      tooltip: `Bump Minor${bumpHint}`,
                      onClick: () => requestDeployConfirm("minor", snapshot, selEnv),
                    }).flex_1()
                  )
                  .child(
                    neoButton("dep-major", selEnv === "dev" ? "MAJ -dev" : "MAJOR", t, {
                      solid: selEnv === "prod",
                      bg: selEnv === "prod" ? t.unknown : t.raised,
                      fg: selEnv === "prod" ? "#0b0c12" : t.unknown,
                      h: 27,
                      size: 9,
                      tooltip: `Bump Major${bumpHint}`,
                      onClick: () => requestDeployConfirm("major", snapshot, selEnv),
                    }).flex_1()
                  )
              );
          })()
        )
    );
}
