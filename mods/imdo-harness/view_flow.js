import { div, PathBuilder } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared, setShared } from "herdr";
import { icon, neoCard, neoButton, neoBadge, statusMeta } from "./ui.js";
import { computePipelineNodes, SELECTED_NODE_KEY } from "./state.js";
import { focusWorkerTerminal, autoDispatchTasks, switchCenterView, triggerDeploy } from "./actions.js";

const NODE_W = 152;
const NODE_H = 74;
const COL_X = [18, 198, 378, 558];
const CANVAS_W = 730;
const CANVAS_H = 316;

const NODE_LAYOUT = {
  raw_note: { x: COL_X[0], y: 20, inSide: null, outSide: "right" },
  discuss:  { x: COL_X[1], y: 20, inSide: "left", outSide: "right" },
  options:  { x: COL_X[2], y: 20, inSide: "left", outSide: "right" },
  planner:  { x: COL_X[3], y: 20, inSide: "left", outSide: "bottom" },
  track_a:  { x: COL_X[2], y: 128, inSide: "right", outSide: "left" },
  track_b:  { x: COL_X[2], y: 222, inSide: "right", outSide: "left" },
  track_c:  { x: COL_X[1], y: 175, inSide: "right", outSide: "left" },
  deployer: { x: COL_X[0], y: 175, inSide: "right", outSide: null },
};

const EDGES = [
  ["raw_note", "discuss"],
  ["discuss", "options"],
  ["options", "planner"],
  ["planner", "track_a"],
  ["planner", "track_b"],
  ["track_a", "track_c"],
  ["track_b", "track_c"],
  ["track_c", "deployer"],
];

function nodeRect(n) {
  const l = NODE_LAYOUT[n.id] ?? { x: 20, y: 20, inSide: "left", outSide: "right" };
  return { x: l.x, y: l.y, w: NODE_W, h: NODE_H, inSide: l.inSide, outSide: l.outSide };
}

function portPoint(rect, side) {
  if (side === "left") return [rect.x, rect.y + rect.h / 2];
  if (side === "right") return [rect.x + rect.w, rect.y + rect.h / 2];
  if (side === "bottom") return [rect.x + rect.w / 2, rect.y + rect.h];
  return [rect.x + rect.w / 2, rect.y];
}

function edgeColor(fromNode, toNode, t) {
  if (toNode.status === "working") return t.working ?? "#22d3ee";
  if (fromNode.status === "done" && (toNode.status === "done" || toNode.status === "pending")) return t.done ?? "#a3e635";
  if (toNode.status === "blocked") return t.blocked ?? "#facc15";
  return t.border ?? "#363b54";
}

function buildGridPath() {
  const pb = PathBuilder.stroke(1);
  for (let x = 24; x < CANVAS_W; x += 28) {
    pb.move_to(x, 0).line_to(x, CANVAS_H);
  }
  for (let y = 24; y < CANVAS_H; y += 28) {
    pb.move_to(0, y).line_to(CANVAS_W, y);
  }
  return pb.build();
}

function buildEdgePath(fromRect, toRect, dashed) {
  const [x1, y1] = portPoint(fromRect, fromRect.outSide);
  const [x2, y2] = portPoint(toRect, toRect.inSide);
  let c1x = x1, c1y = y1, c2x = x2, c2y = y2;
  if (fromRect.outSide === "bottom" && toRect.inSide === "right") {
    c1x = x1;
    c1y = y2;
    c2x = x2 + 44;
    c2y = y2;
  } else if (fromRect.outSide === "right" && toRect.inSide === "left") {
    const dx = Math.max(20, (x2 - x1) * 0.55);
    c1x = x1 + dx;
    c2x = x2 - dx;
  } else {
    const dx = Math.max(22, Math.abs(x1 - x2) * 0.55);
    c1x = x1 - dx;
    c2x = x2 + dx;
  }
  const pb = PathBuilder.stroke(3).move_to(x1, y1).cubic_bezier_to(x2, y2, c1x, c1y, c2x, c2y);
  if (dashed) pb.dash_array([6, 5]);
  return pb.build();
}

export function renderFlowView(view, t) {
  const snapshot = view.snapshot;
  const merged = view.mergedWorkers;
  const nodes = computePipelineNodes(snapshot, merged);
  const nodeMap = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const selectedId = shared(SELECTED_NODE_KEY) ?? "track_a";
  const selected = nodeMap[selectedId] ?? nodes[0];
  const canPaint = typeof globalThis.window?.paint_path === "function";

  // Find tasks & worker matching selected node
  const selTrack = selected.id === "track_a" ? "A" : selected.id === "track_b" ? "B" : selected.id === "track_c" ? "C" : null;
  const selTasks = selTrack ? (snapshot?.tasks ?? []).filter((tk) => tk.track === selTrack) : [];
  const selWorker =
    selected.id === "discuss" || selected.id === "planner"
      ? merged.find((w) => w.role === "analyst")
      : selected.id === "deployer"
        ? merged.find((w) => w.role === "deployer")
        : selTrack
          ? merged.find((w) => !w.unmanaged && w.track === selTrack)
          : null;
  const events = (snapshot?.state?.events ?? []).filter((ev) => !selected.id || ev.node === selected.id || selected.id === "raw_note").slice(0, 5);
  const smSel = statusMeta(selected.status, t);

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
            .child(icon("flow", 16, t.working))
            .child(div().text_size(14).font_bold().text_color(t.foreground).child("AGENT PIPELINE FLOW"))
            .child(neoBadge("n8n GRAPH", t.raised, t.muted, { border: t.border, h: 19, px: 6, size: 9 }))
        )
        .child(
          h_flex()
            .gap(6)
            .child(neoBadge("WORKING", t.working, "#0b0c12", { h: 18, px: 6, size: 8.5 }))
            .child(neoBadge("WAITING", t.blocked, "#0b0c12", { h: 18, px: 6, size: 8.5 }))
            .child(neoBadge("DONE", t.done, "#0b0c12", { h: 18, px: 6, size: 8.5 }))
        )
    )
    // Scrollable n8n Node Canvas
    .child(
      div()
        .id("flow-canvas-scroll")
        .w_full()
        .h(CANVAS_H + 16)
        .flex_none()
        .overflow_x_scrollbar()
        .rounded(14)
        .border_t_2()
        .border_l_2()
        .border_r(3)
        .border_b(4)
        .border_color(t.border)
        .bg(t.canvas ?? "#0b0c12")
        .child(
          div()
            .relative()
            .w(CANVAS_W)
            .h(CANVAS_H)
            // Subtle Grid Layer
            .when(canPaint, (el) =>
              el.child(
                globalThis.window
                  .paint_path(buildGridPath(), "#1a1e2e")
                  .absolute()
                  .top(0)
                  .left(0)
                  .w(CANVAS_W)
                  .h(CANVAS_H)
              )
            )
            // Bezier Edges Layer
            .when(canPaint, (el) =>
              el.children(
                EDGES.map(([fromId, toId]) => {
                  const fn = nodeMap[fromId];
                  const tn = nodeMap[toId];
                  if (!fn || !tn) return div();
                  const col = edgeColor(fn, tn, t);
                  const dashed = tn.status !== "done" && tn.status !== "working";
                  const path = buildEdgePath(nodeRect(fn), nodeRect(tn), dashed);
                  return globalThis.window
                    .paint_path(path, col)
                    .absolute()
                    .top(0)
                    .left(0)
                    .w(CANVAS_W)
                    .h(CANVAS_H);
                })
              )
            )
            // Node Cards Layer
            .children(
              nodes.map((n) => {
                const r = nodeRect(n);
                const sm = statusMeta(n.status, t);
                const isSel = selected.id === n.id;
                const isWorking = n.status === "working";
                const borderCol = isSel ? "#ffffff" : isWorking ? t.working : n.status === "done" ? t.done : n.status === "blocked" ? t.blocked : t.border;
                return div()
                  .id(`flow-node-${n.id}`)
                  .absolute()
                  .left(r.x)
                  .top(r.y)
                  .w(r.w)
                  .h(r.h)
                  .rounded(12)
                  .bg(t.surface)
                  .border_t_2()
                  .border_l_2()
                  .border_r(3)
                  .border_b(4)
                  .border_color(borderCol)
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover))
                  .on_click(() => setShared(SELECTED_NODE_KEY, n.id))
                  // Input port dot
                  .when(r.inSide === "left", (p) =>
                    p.child(div().absolute().left(-6).top(NODE_H / 2 - 5).size(10).rounded_full().bg(sm.color).border_2().border_color("#05060a"))
                  )
                  .when(r.inSide === "right", (p) =>
                    p.child(div().absolute().right(-6).top(NODE_H / 2 - 5).size(10).rounded_full().bg(sm.color).border_2().border_color("#05060a"))
                  )
                  // Output port dot
                  .when(r.outSide === "right", (p) =>
                    p.child(div().absolute().right(-6).top(NODE_H / 2 - 5).size(10).rounded_full().bg(sm.color).border_2().border_color("#05060a"))
                  )
                  .when(r.outSide === "left", (p) =>
                    p.child(div().absolute().left(-6).top(NODE_H / 2 - 5).size(10).rounded_full().bg(sm.color).border_2().border_color("#05060a"))
                  )
                  .when(r.outSide === "bottom", (p) =>
                    p.child(div().absolute().left(NODE_W / 2 - 5).bottom(-6).size(10).rounded_full().bg(sm.color).border_2().border_color("#05060a"))
                  )
                  // Card content
                  .child(
                    v_flex()
                      .size_full()
                      .p(8)
                      .justify_between()
                      .child(
                        h_flex()
                          .items_center()
                          .justify_between()
                          .gap(4)
                          .child(
                            h_flex()
                              .items_center()
                              .gap(5)
                              .min_w_0()
                              .child(div().size(8).rounded_full().flex_none().bg(sm.color).when(isWorking, (d) => d.loop("opacity", { from: 0.3, to: 1, period: 800 })))
                              .child(div().text_size(11).font_bold().text_color(t.foreground).truncate().child(n.title))
                          )
                      )
                      .child(
                        v_flex()
                          .gap(1)
                          .child(div().text_size(9.5).text_color(t.dim).truncate().child(n.subtitle))
                          .child(
                            h_flex()
                              .items_center()
                              .justify_between()
                              .child(div().text_size(9.5).font_semibold().text_color(n.color).truncate().child(n.worker))
                              .child(neoBadge(n.metric, t.canvas, t.foreground, { border: t.border, h: 15, px: 4, size: 8 }))
                          )
                      )
                  );
              })
            )
        )
    )
    // Selected Node Detail Inspector
    .child(
      neoCard(t, { borderColor: smSel.color, pad: 12, gap: 9 })
        .flex_1()
        .min_h(0)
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
                .child(div().size(12).rounded(4).bg(selected.color).border_1().border_color("#05060a"))
                .child(div().text_size(13).font_bold().text_color(t.foreground).child(`${selected.title} · ${selected.subtitle}`))
                .child(neoBadge(smSel.label, smSel.color, smSel.ink, { h: 18, px: 6, size: 9 }))
                .child(neoBadge(`WORKER: ${selWorker?.name ?? selected.worker}`, t.raised, t.foreground, { border: t.border, h: 18, px: 6, size: 9 }))
            )
            .child(
              h_flex()
                .gap(6)
                .when(Boolean(selWorker?.terminal || selWorker?.pane), (el) =>
                  el.child(
                    neoButton("flow-focus-w", "FOCUS TERMINAL", t, {
                      solid: true,
                      bg: t.working,
                      fg: "#0b0c12",
                      h: 26,
                      size: 9.5,
                      onClick: () => focusWorkerTerminal(selWorker),
                    })
                  )
                )
                .when(selected.id === "raw_note" || selected.id === "discuss" || selected.id === "options", (el) =>
                  el.child(
                    neoButton("flow-open-disc", "OPEN NOTES & OPTIONS", t, {
                      solid: true,
                      bg: t.blocked,
                      fg: "#0b0c12",
                      h: 26,
                      size: 9.5,
                      onClick: () => switchCenterView("discuss-view"),
                    })
                  )
                )
                .when(selected.id === "track_a" || selected.id === "track_b" || selected.id === "track_c", (el) =>
                  el.child(
                    neoButton("flow-dispatch", "AUTO-ASSIGN", t, {
                      solid: true,
                      bg: t.solid,
                      fg: t.solid_foreground,
                      h: 26,
                      size: 9.5,
                      onClick: () => autoDispatchTasks(snapshot, merged),
                    })
                  )
                )
                .when(selected.id === "deployer", (el) =>
                  el.child(
                    neoButton("flow-release", "RELEASE PUBLISH", t, {
                      solid: true,
                      bg: t.done,
                      fg: "#0b0c12",
                      icon: "rocket",
                      h: 26,
                      size: 9.5,
                      onClick: () => triggerDeploy("minor", snapshot, merged),
                    })
                  )
                )
            )
        )
        // Details Grid (Tasks + Recent Events)
        .child(
          h_flex()
            .flex_1()
            .min_h(0)
            .gap(12)
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(5)
                .overflow_y_scrollbar()
                .child(div().text_size(10).font_bold().text_color(t.muted).child(selTrack ? `TRACK ${selTrack} TASKS (${selTasks.length})` : "STAGE SUMMARY"))
                .when(selTasks.length === 0, (el) =>
                  el.child(div().text_size(11).text_color(t.dim).child(selTrack ? "No tasks assigned to this track yet." : `Metric: ${selected.metric} · Click any node in the graph above to inspect worker progress and live tasks.`))
                )
                .children(
                  selTasks.map((tk) => {
                    const tsm = statusMeta(tk.status, t);
                    return h_flex()
                      .px(8)
                      .py(5)
                      .rounded(8)
                      .bg(t.canvas)
                      .border_1()
                      .border_color(t.border)
                      .items_center()
                      .justify_between()
                      .gap(6)
                      .child(
                        h_flex()
                          .gap(6)
                          .items_center()
                          .min_w_0()
                          .child(neoBadge(tk.id, selected.color, "#0b0c12", { h: 16, px: 4, size: 8.5 }))
                          .child(div().text_size(11).text_color(t.foreground).truncate().child(tk.title))
                      )
                      .child(neoBadge(tsm.label, tsm.color, tsm.ink, { h: 16, px: 4, size: 8 }));
                  })
                )
            )
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(5)
                .overflow_y_scrollbar()
                .child(div().text_size(10).font_bold().text_color(t.muted).child("RECENT EVENTS"))
                .when(events.length === 0, (el) =>
                  el.child(div().text_size(11).text_color(t.dim).child("Events appear here automatically as workers run /do, /discuss, and /release."))
                )
                .children(
                  events.map((ev) =>
                    h_flex()
                      .px(8)
                      .py(5)
                      .rounded(8)
                      .bg(t.canvas)
                      .border_1()
                      .border_color(t.border)
                      .items_center()
                      .justify_between()
                      .gap(6)
                      .child(div().text_size(10.5).text_color(t.foreground).truncate().child(`${ev.worker ?? "agent"}: ${ev.message ?? ev.task ?? ""}`))
                      .child(div().text_size(9).text_color(t.dim).child(ev.status ?? ""))
                  )
                )
            )
        )
    );
}
