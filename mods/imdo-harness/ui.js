import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";

export const ICON = (name) => `mods/imdo-harness/icons/${name}.svg`;

export function icon(name, size = 14, color = null) {
  const el = svg(ICON(name)).size(size).flex_none();
  return color ? el.text_color(color) : el;
}

export const ROLE_COLORS = {
  analyst: "#a78bfa",
  worker: "#22d3ee",
  frontend: "#22d3ee",
  backend: "#facc15",
  verifier: "#fb7185",
  deployer: "#a3e635",
};

export function inkOn(hex) {
  if (!hex || typeof hex !== "string" || !hex.startsWith("#") || hex.length < 7) return "#0b0c12";
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.58 ? "#0b0c12" : "#f8f9fd";
}

export function statusMeta(status, t) {
  const s = String(status ?? "idle").toLowerCase();
  if (s === "working" || s === "in_progress" || s === "running") {
    return { label: "WORKING", color: t.working ?? "#22d3ee", bg: "#0e2b33", ink: "#0b0c12" };
  }
  if (s === "interrupted" || s === "disconnected" || s === "stale") {
    return { label: s === "stale" ? "STALE" : "RETRY", color: t.unknown ?? "#fb7185", bg: "#33141c", ink: "#0b0c12" };
  }
  if (s === "blocked" || s === "awaiting_user" || s === "discussing" || s === "incomplete" || s === "partial") {
    return { label: s === "awaiting_user" ? "CHOOSE" : s === "discussing" ? "DISCUSS" : "BLOCKED", color: t.blocked ?? "#facc15", bg: "#2e270c", ink: "#0b0c12" };
  }
  if (s === "done" || s === "completed" || s === "decided" || s === "planned") {
    return { label: s === "decided" ? "DECIDED" : s === "planned" ? "PLANNED" : "DONE", color: t.done ?? "#a3e635", bg: "#1c2b0d", ink: "#0b0c12" };
  }
  if (s === "pending" || s === "raw" || s === "queued") {
    return { label: s === "raw" ? "RAW" : "TODO", color: t.accent ?? "#a78bfa", bg: "#231d3d", ink: "#0b0c12" };
  }
  if (s === "error" || s === "failed") {
    return { label: "ERROR", color: t.unknown ?? "#fb7185", bg: "#33141c", ink: "#0b0c12" };
  }
  return { label: "IDLE", color: t.idle ?? "#6e7694", bg: t.raised ?? "#212536", ink: t.foreground ?? "#f1f3fa" };
}

/** Soft-rounded dark neo-brutalist card with thick crisp bevel border. */
export function neoCard(t, opts = {}) {
  const borderColor = opts.borderColor ?? t.border ?? "#363b54";
  const bg = opts.bg ?? t.surface ?? "#191c2a";
  const radius = opts.radius ?? 12;
  const pad = opts.pad ?? 10;
  const el = v_flex()
    .bg(bg)
    .rounded(radius)
    .border_t_2()
    .border_l_2()
    .border_r(3)
    .border_b(4)
    .border_color(borderColor)
    .p(pad);
  return opts.gap ? el.gap(opts.gap) : el;
}

/** Tactile neo-brutalist action button. */
export function neoButton(id, label, t, opts = {}) {
  const fill = opts.bg ?? t.raised ?? "#212536";
  const border = opts.border ?? (opts.solid ? "#05060a" : t.border ?? "#363b54");
  const textColor = opts.fg ?? (opts.solid ? inkOn(fill) : t.foreground ?? "#f1f3fa");
  const hoverBg = opts.hoverBg ?? (opts.solid ? fill : t.hover ?? "#282d42");
  const h = opts.h ?? 28;
  const el = h_flex()
    .id(id)
    .h(h)
    .px(opts.px ?? 10)
    .gap(5)
    .items_center()
    .justify_center()
    .rounded(opts.radius ?? 9)
    .bg(fill)
    .border_t_1()
    .border_l_1()
    .border_r_2()
    .border_b_3()
    .border_color(border)
    .text_color(textColor)
    .text_size(opts.size ?? 11.5)
    .font_bold()
    .cursor_pointer()
    .hover((s) => s.bg(hoverBg).opacity(opts.solid ? 0.9 : 1));
  if (opts.onClick) el.on_click(opts.onClick);
  if (opts.tooltip) el.tooltip(opts.tooltip);
  if (opts.icon) el.child(icon(opts.icon, opts.iconSize ?? 12, textColor));
  if (label) el.child(div().child(label));
  return el;
}

/** Compact neo-brutalist pill badge. */
export function neoBadge(text, bg, fg = null, opts = {}) {
  return h_flex()
    .px(opts.px ?? 6)
    .h(opts.h ?? 18)
    .items_center()
    .justify_center()
    .rounded(opts.radius ?? 6)
    .bg(bg)
    .border_1()
    .border_color(opts.border ?? "#05060a")
    .text_color(fg ?? inkOn(bg))
    .text_size(opts.size ?? 9.5)
    .font_bold()
    .flex_none()
    .child(text);
}

/** Progress bar with neo-brutalist outer frame. */
export function neoBar(pct, color, t, h = 10) {
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  const fillW = clamped <= 0 ? 0 : Math.max(2, clamped);
  return div()
    .w_full()
    .h(h)
    .rounded(h / 2)
    .bg(t.canvas ?? "#0b0c12")
    .border_1()
    .border_color(t.border ?? "#363b54")
    .overflow_hidden()
    .child(
      div()
        .h_full()
        .w(`${fillW}%`)
        .rounded(h / 2)
        .bg(color)
    );
}

export function formatResetCountdown(iso) {
  if (!iso) return "";
  const ms = Date.parse(iso) - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return "resetting";
  const mins = Math.floor(ms / 60000);
  const days = Math.floor(mins / 1440);
  const hrs = Math.floor((mins % 1440) / 60);
  const remM = mins % 60;
  if (days > 0) return `${days}d ${hrs}h`;
  if (hrs > 0) return `${hrs}h ${remM}m`;
  return `${remM}m`;
}

export function quotaColor(pct, t) {
  if (pct <= 20) return t.unknown ?? "#fb7185";
  if (pct <= 45) return t.blocked ?? "#facc15";
  return t.done ?? "#a3e635";
}

export function shortTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
