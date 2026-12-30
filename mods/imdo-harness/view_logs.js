import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { icon, neoCard, neoBadge, neoButton, statusMeta } from "./ui.js";
import { focusWorkerTerminal } from "./actions.js";

function kindMeta(kind, t) {
  const k = String(kind ?? "info").toLowerCase();
  if (k === "discuss") return { label: "DISCUSS", col: "#a78bfa" };
  if (k === "task") return { label: "TASK", col: "#22d3ee" };
  if (k === "note") return { label: "NOTE", col: "#facc15" };
  if (k === "conflict") return { label: "CONFLICT", col: "#fb7185" };
  if (k === "deploy") return { label: "DEPLOY", col: "#a3e635" };
  return { label: k.toUpperCase(), col: t.muted ?? "#a7afc9" };
}

function fmtWhen(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${d.getDate()}/${d.getMonth() + 1} ${hh}:${mm}:${ss}`;
}

export function renderLogsView(view, t) {
  const snapshot = view.snapshot;
  const merged = view.mergedWorkers;
  const allEvents = Array.isArray(snapshot?.state?.events) ? snapshot.state.events : [];
  const kindFilter = view.logKindFilter ?? "all";
  const workerFilter = view.logWorkerFilter ?? "all";

  const filtered = allEvents.filter((ev) => {
    if (kindFilter !== "all" && String(ev.kind ?? "").toLowerCase() !== kindFilter) return false;
    if (workerFilter !== "all" && !String(ev.worker ?? "").toLowerCase().includes(workerFilter.toLowerCase())) return false;
    return true;
  });

  const kinds = ["all", "discuss", "task", "note", "conflict", "deploy"];
  const workerNames = ["all", ...(snapshot?.workers ?? []).map((w) => w.name)];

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
        .gap(8)
        .child(
          h_flex()
            .items_center()
            .gap(8)
            .child(icon("notes", 16, t.working))
            .child(div().text_size(14).font_bold().text_color(t.foreground).child("HISTORY & AGENT LOGS"))
            .child(neoBadge(`${filtered.length}/${allEvents.length}`, t.accent, "#0b0c12", { h: 19, px: 7, size: 9 }))
        )
        .child(
          neoButton("logs-refresh", "REFRESH", t, {
            icon: "refresh",
            h: 26,
            size: 9.5,
            onClick: (_e, cx) => view.reload(cx, { force: true }),
          })
        )
    )
    // Filters row
    .child(
      v_flex()
        .flex_none()
        .gap(6)
        .child(
          h_flex()
            .gap(5)
            .flex_wrap()
            .children(
              kinds.map((k) => {
                const active = kindFilter === k;
                const km = k === "all" ? { col: t.solid } : kindMeta(k, t);
                return div()
                  .id(`log-kind-${k}`)
                  .px(8)
                  .h(22)
                  .rounded(6)
                  .flex()
                  .items_center()
                  .bg(active ? km.col : t.raised)
                  .border_1()
                  .border_color(active ? "#05060a" : t.border)
                  .text_size(9)
                  .font_bold()
                  .text_color(active ? "#0b0c12" : t.muted)
                  .cursor_pointer()
                  .on_click((_e, cx) => {
                    view.logKindFilter = k;
                    cx.notify();
                  })
                  .child(k.toUpperCase());
              })
            )
        )
        .child(
          h_flex()
            .gap(4)
            .overflow_x_scroll()
            .children(
              workerNames.map((wn) => {
                const active = workerFilter === wn;
                return div()
                  .id(`log-w-${wn}`)
                  .px(7)
                  .h(20)
                  .rounded(6)
                  .flex_none()
                  .flex()
                  .items_center()
                  .bg(active ? t.accent : t.surface)
                  .border_1()
                  .border_color(active ? "#05060a" : t.border)
                  .text_size(9)
                  .font_bold()
                  .text_color(active ? "#0b0c12" : t.dim)
                  .cursor_pointer()
                  .on_click((_e, cx) => {
                    view.logWorkerFilter = wn;
                    cx.notify();
                  })
                  .child(wn === "all" ? "ALL WORKERS" : wn);
              })
            )
        )
    )
    // Events feed
    .child(
      v_flex()
        .id("logs-feed-scroll")
        .flex_1()
        .min_h(0)
        .gap(8)
        .overflow_y_scrollbar()
        .when(filtered.length === 0, (el) =>
          el.child(
            neoCard(t, { pad: 18, gap: 6 })
              .child(div().text_size(12.5).font_bold().text_color(t.foreground).child("No logs recorded yet"))
              .child(
                div()
                  .text_size(11)
                  .text_color(t.muted)
                  .child("Every saved note, /discuss dispatch, task assignment, conflict alert, and Deployer release is recorded automatically in .imdo/state.json along with the core prompt sent to each worker.")
              )
          )
        )
        .children(
          filtered.map((ev, idx) => {
            const km = kindMeta(ev.kind, t);
            const sm = statusMeta(ev.status, t);
            const wObj = merged.find((w) => w.name === ev.worker);
            return neoCard(t, { pad: 10, gap: 6, radius: 11, borderColor: ev.kind === "conflict" ? t.unknown : t.border })
              .child(
                h_flex()
                  .items_center()
                  .justify_between()
                  .gap(6)
                  .child(
                    h_flex()
                      .items_center()
                      .gap(5)
                      .flex_wrap()
                      .child(neoBadge(km.label, km.col, "#0b0c12", { h: 17, px: 5, size: 8.5 }))
                      .child(neoBadge(ev.worker || "system", t.raised, t.foreground, { border: t.border, h: 17, px: 6, size: 9 }))
                      .when(Boolean(ev.task), (el) => el.child(neoBadge(ev.task, t.canvas, t.accent, { border: t.accent, h: 17, px: 5, size: 8.5 })))
                      .when(Boolean(ev.model), (el) => el.child(neoBadge(ev.model, t.canvas, t.muted, { border: t.border, h: 17, px: 5, size: 8 })))
                      .when(Boolean(ev.status), (el) => el.child(neoBadge(sm.label, sm.color, sm.ink, { h: 16, px: 4, size: 8 })))
                  )
                  .child(
                    h_flex()
                      .items_center()
                      .gap(6)
                      .child(div().text_size(9.5).text_color(t.dim).child(fmtWhen(ev.at)))
                      .when(Boolean(wObj?.terminal), (el) =>
                        el.child(
                          neoButton(`log-focus-${idx}`, "FOCUS", t, {
                            h: 20,
                            px: 6,
                            size: 8.5,
                            onClick: () => focusWorkerTerminal(wObj),
                          })
                        )
                      )
                  )
              )
              .child(div().text_size(11.5).font_semibold().text_color(t.foreground).child(ev.message || "-"))
              .when(Boolean(ev.prompt), (el) =>
                el.child(
                  div()
                    .p(8)
                    .rounded(8)
                    .bg(t.canvas)
                    .border_1()
                    .border_color(t.border)
                    .text_size(10.5)
                    .text_color(t.muted)
                    .child(ev.prompt)
                )
              );
          })
        )
    );
}
