import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { panes, props, run } from "herdr";
import { icon, neoBadge, statusMeta } from "./ui.js";
import { resetAgentSession } from "./actions.js";

export function renderPaneHeader(_view, t) {
  const paneId = props()?.pane;
  const p = panes().find((x) => x.pane === paneId);
  if (!p) return h_flex().size_full().bg(t.surface);
  const sm = statusMeta(p.status, t);
  const title = p.name || p.title || p.program?.name || "Terminal";
  const shortCwd = p.cwd ? p.cwd.split("/").filter(Boolean).slice(-2).join("/") : "";

  const btn = (id, label, tip, onClick) =>
    div()
      .id(id)
      .h(22)
      .px(6)
      .rounded(6)
      .flex()
      .items_center()
      .justify_center()
      .bg(t.raised)
      .border_1()
      .border_color(t.border)
      .text_size(10)
      .font_bold()
      .text_color(t.muted)
      .cursor_pointer()
      .tooltip(tip)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click(onClick)
      .child(label);

  return h_flex()
    .size_full()
    .px(10)
    .gap(8)
    .items_center()
    .justify_between()
    .bg(p.focused ? (t.raised ?? "#212536") : (t.surface ?? "#191c2a"))
    .border_b_2()
    .border_color(p.focused ? t.accent : t.border)
    .child(
      h_flex()
        .items_center()
        .gap(7)
        .min_w_0()
        .flex_1()
        .child(div().size(8).rounded_full().flex_none().bg(p.status ? sm.color : t.dim))
        .child(div().text_size(11.5).font_bold().text_color(t.foreground).truncate().child(title))
        .when(Boolean(p.branch), (el) =>
          el.child(
            h_flex()
              .items_center()
              .gap(3)
              .px(6)
              .h(18)
              .rounded(6)
              .bg(t.canvas)
              .border_1()
              .border_color(t.border)
              .child(icon("branch", 10, t.accent))
              .child(div().text_size(9.5).text_color(t.muted).child(p.branch))
          )
        )
        .when(Boolean(shortCwd), (el) => el.child(div().text_size(10).text_color(t.dim).truncate().child(shortCwd)))
    )
    .child(
      h_flex()
        .items_center()
        .gap(4)
        .flex_none()
        .when(Boolean(p.status), (el) =>
          el
            .child(neoBadge(sm.label, sm.color, sm.ink, { h: 18, px: 5, size: 8.5 }))
            .child(btn(`pane-clr-${p.pane}`, "NEW", "Segarkan sesi agent baru (/clear) di tab ini", () => resetAgentSession(p.terminal, title)))
        )
        .child(btn(`pane-sr-${p.pane}`, "R", "Split right", () => run("pane.split", { pane: p.pane, direction: "right" })))
        .child(btn(`pane-sd-${p.pane}`, "D", "Split down", () => run("pane.split", { pane: p.pane, direction: "down" })))
        .child(btn(`pane-zm-${p.pane}`, p.zoomed ? "-" : "Z", "Zoom pane", () => run("pane.zoom", { pane: p.pane })))
        .child(btn(`pane-cl-${p.pane}`, "x", "Close pane", () => run("pane.close", { pane: p.pane })))
    );
}
