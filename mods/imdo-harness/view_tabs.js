import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, run, shared, window, layout } from "herdr";
import { icon, neoButton, neoBadge, statusMeta } from "./ui.js";
import { ACTIVE_VIEW_KEY as VIEW_KEY } from "./state.js";
import { switchCenterView } from "./actions.js";

function findNode(node, id) {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  if (Array.isArray(node.children)) {
    for (const ch of node.children) {
      const hit = findNode(ch, id);
      if (hit) return hit;
    }
  }
  return null;
}

function navPill(id, label, iconName, viewId, activeView, t, count = 0, badgeOpts = null) {
  const active = activeView === viewId;
  const bg = active ? (t.accent ?? "#a78bfa") : (t.raised ?? "#212536");
  const fg = active ? "#0b0c12" : (t.muted ?? "#a7afc9");
  const badgeLabel = badgeOpts?.text ?? (count > 0 ? String(count) : "");
  const badgeBg = active ? "#0b0c12" : (badgeOpts?.bg ?? t.blocked);
  const badgeFg = active ? "#ffffff" : (badgeOpts?.fg ?? "#0b0c12");
  return h_flex()
    .id(id)
    .h(30)
    .px(10)
    .gap(5)
    .flex_none()
    .items_center()
    .rounded(9)
    .bg(bg)
    .border_t_1()
    .border_l_1()
    .border_r_2()
    .border_b_3()
    .border_color(active ? "#05060a" : t.border)
    .text_color(fg)
    .text_size(11)
    .font_bold()
    .cursor_pointer()
    .hover((s) => s.bg(active ? bg : t.hover).text_color(active ? fg : t.foreground))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click(() => switchCenterView(viewId))
    .child(icon(iconName, 12, fg))
    .child(div().child(label))
    .when(Boolean(badgeLabel), (el) => el.child(neoBadge(badgeLabel, badgeBg, badgeFg, { h: 15, px: 4, size: 8.5 })));
}

export function renderTabsBar(view, t) {
  const activeSpace = spaces().find((s) => s.active) ?? null;
  const tabs = activeSpace?.tabs ?? [];
  const stackNode = findNode(layout(), "center-stack");
  const activeView = stackNode?.active ?? shared(VIEW_KEY) ?? "terminal-view";
  const pendingNotes = (view.snapshot?.notes ?? []).filter((n) => n.status === "raw").length;
  const awaitingDiscs = (view.snapshot?.discussions ?? []).filter((d) => d.status === "awaiting_user").length;
  const tasks = view.snapshot?.tasks ?? [];
  const pendingTasks = tasks.filter((tk) => tk.status !== "completed" && tk.status !== "removed").length;
  const hasUntrackedActive = (view.mergedWorkers ?? []).some((w) => !w.unmanaged && w.liveWorkingUntracked);
  const scanOffline = Boolean(view.snapshot?.scanOffline);
  const kanbanBadge = scanOffline && pendingTasks === 0
    ? { text: "!", bg: t.unknown, fg: "#0b0c12" }
    : pendingTasks === 0 && hasUntrackedActive
      ? { text: "LIVE", bg: t.working, fg: "#0b0c12" }
      : scanOffline
        ? { text: `${pendingTasks}!`, bg: t.unknown, fg: "#0b0c12" }
        : null;
  const w = window();

  return h_flex()
    .size_full()
    .px(10)
    .gap(8)
    .items_center()
    .justify_between()
    .bg(t.chrome)
    // View mode pills (Term / Kanban / Notes / Flow)
    .child(
      h_flex()
        .items_center()
        .gap(5)
        .flex_none()
        .child(navPill("nav-term", "TERM", "terminal", "terminal-view", activeView, t))
        .child(navPill("nav-kanban", "KANBAN", "kanban", "kanban-view", activeView, t, pendingTasks, kanbanBadge))
        .child(navPill("nav-discuss", "NOTES", "notes", "discuss-view", activeView, t, pendingNotes + awaitingDiscs))
        .child(navPill("nav-flow", "FLOW", "flow", "flow-view", activeView, t))
        .child(navPill("nav-logs", "LOGS", "gauge", "logs-view", activeView, t))
    )
    // Active terminal session tabs strip
    .child(
      h_flex()
        .flex_1()
        .min_w_0()
        .gap(5)
        .items_center()
        .overflow_x_scroll()
        .children(
          tabs.map((tab) => {
            const sm = statusMeta(tab.status, t);
            const active = tab.active && activeView === "terminal-view";
            return h_flex()
              .id(`imdo-tab-${tab.id}`)
              .h(28)
              .px(9)
              .gap(5)
              .flex_none()
              .items_center()
              .rounded(8)
              .bg(active ? (t.selected ?? "#312c52") : (t.surface ?? "#191c2a"))
              .border_1()
              .border_color(active ? t.accent : t.border)
              .text_color(active ? t.foreground : t.muted)
              .text_size(11)
              .cursor_pointer()
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .on_click(() => {
                run("tab.select", { id: tab.id });
                switchCenterView("terminal-view");
              })
              .when(Boolean(tab.status), (el) => el.child(div().size(6).rounded_full().bg(sm.color)))
              .child(div().truncate().max_w(130).child(tab.name))
              .when(tabs.length > 1, (el) =>
                el.child(
                  div()
                    .id(`imdo-tab-close-${tab.id}`)
                    .text_color(t.dim)
                    .hover((s) => s.text_color(t.unknown))
                    .on_click((_e, cx) => {
                      cx.stop_propagation();
                      run("tab.close", { id: tab.id });
                    })
                    .child(icon("x", 10, t.dim))
                )
              );
          })
        )
        .child(
          neoButton("imdo-tab-new", "", t, {
            icon: "plus",
            h: 26,
            px: 7,
            tooltip: "New terminal tab in active project directory",
            onClick: () => {
              const info = view.snapshot?.info;
              const targetFolder = String(info?.remote ? (info?.remoteFolder || "") : (info?.dir || "")).trim().replace(/\/+$/, "");
              run("tab.new", targetFolder ? { folder: targetFolder } : {});
              switchCenterView("terminal-view");
            },
          }).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        )
    )
    // Right controls: Dashboard toggle + window controls
    .child(
      h_flex()
        .items_center()
        .gap(6)
        .flex_none()
        .child(
          neoButton("toggle-dash", "DASH", t, {
            icon: "panel",
            h: 30,
            px: 9,
            size: 10.5,
            tooltip: "Toggle Right Dashboard",
            onClick: () => run("layout.toggle", { id: "dashboard-panel" }),
          }).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        )
        .when(Boolean(w?.buttons), (el) =>
          el.child(
            h_flex()
              .gap(4)
              .pl(4)
              .border_l_1()
              .border_color(t.border)
              .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
              .child(
                div()
                  .id("win-min")
                  .size(22)
                  .rounded(6)
                  .flex()
                  .items_center()
                  .justify_center()
                  .bg(t.raised)
                  .hover((s) => s.bg(t.blocked).text_color("#0b0c12"))
                  .cursor_pointer()
                  .text_size(12)
                  .text_color(t.muted)
                  .on_click(() => run("window.minimize"))
                  .child("-")
              )
              .child(
                div()
                  .id("win-max")
                  .size(22)
                  .rounded(6)
                  .flex()
                  .items_center()
                  .justify_center()
                  .bg(t.raised)
                  .hover((s) => s.bg(t.done).text_color("#0b0c12"))
                  .cursor_pointer()
                  .text_size(11)
                  .text_color(t.muted)
                  .on_click(() => run("window.maximize"))
                  .child("+")
              )
              .child(
                div()
                  .id("win-cls")
                  .size(22)
                  .rounded(6)
                  .flex()
                  .items_center()
                  .justify_center()
                  .bg(t.raised)
                  .hover((s) => s.bg(t.unknown).text_color("#0b0c12"))
                  .cursor_pointer()
                  .text_size(11)
                  .text_color(t.muted)
                  .on_click(() => run("window.close"))
                  .child("x")
              )
          )
        )
    );
}
