import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Textarea } from "gpui-base";
import { shared, setShared, openOverlay } from "herdr";
import { icon, neoCard, neoButton, neoBadge, statusMeta } from "./ui.js";
import { SELECTED_DISC_KEY } from "./state.js";
import { getModelConfig, shortModelLabel } from "./quota.js";
import { addRawNote, deleteNote, resetNoteToRaw, selectDiscussionOption, pickAllRecommended, triggerDiscussForNote, triggerImprovementsForDiscussion } from "./actions.js";

export function renderDiscussView(view, t) {
  const snapshot = view.snapshot;
  const merged = view.mergedWorkers;
  const notes = snapshot?.notes ?? [];
  const discs = snapshot?.discussions ?? [];
  const selId = shared(SELECTED_DISC_KEY);
  const selectedDisc = discs.find((d) => d.id === selId) ?? discs[0] ?? null;

  return h_flex()
    .size_full()
    .min_h(0)
    .bg(t.chrome)
    .p(12)
    .gap(12)
    // LEFT: Raw Notes Inbox + Quick Add Form
    .child(
      v_flex()
        .w(310)
        .flex_none()
        .h_full()
        .min_h(0)
        .gap(10)
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(7)
            .child(
              h_flex()
                .items_center()
                .gap(7)
                .child(icon("notes", 15, t.accent))
                .child(div().text_size(13).font_bold().text_color(t.foreground).child("RAW NOTES INBOX"))
                .child(neoBadge(String(notes.length), t.accent, "#0b0c12", { h: 17, px: 5, size: 9 }))
            )
            .child(
              neoBadge(
                snapshot?.info?.remote ? "SYNCED REMOTE" : "SAVED .imdo",
                t.done,
                "#0b0c12",
                { h: 16, px: 5, size: 7.5 }
              )
            )
        )
        // Quick Add Composer
        .child(
          neoCard(t, { pad: 10, gap: 7, borderColor: t.accent })
            .child(div().text_size(10).font_bold().text_color(t.muted).child("NEW RAW NOTE"))
            .child(
              div()
                .rounded(8)
                .bg(t.canvas)
                .border_1()
                .border_color(t.input)
                .px(8)
                .py(5)
                .text_size(11.5)
                .text_color(t.foreground)
                .child(Input.new(view.noteTitleInput))
            )
            .child(
              div()
                .rounded(8)
                .bg(t.canvas)
                .border_1()
                .border_color(t.input)
                .px(8)
                .py(5)
                .h(62)
                .text_size(11)
                .text_color(t.foreground)
                .child(Textarea.new(view.noteBodyInput))
            )
            .child(
              h_flex()
                .items_center()
                .justify_between()
                .gap(6)
                .child(
                  h_flex()
                    .gap(4)
                    .children(
                      ["low", "med", "high"].map((p) => {
                        const active = view.notePriority === p;
                        const col = p === "high" ? t.unknown : p === "med" ? t.blocked : t.done;
                        return div()
                          .id(`prio-${p}`)
                          .px(6)
                          .h(22)
                          .rounded(6)
                          .flex()
                          .items_center()
                          .bg(active ? col : t.raised)
                          .border_1()
                          .border_color(active ? "#05060a" : t.border)
                          .text_size(9)
                          .font_bold()
                          .text_color(active ? "#0b0c12" : t.muted)
                          .cursor_pointer()
                          .on_click((_e, cx) => {
                            view.notePriority = p;
                            cx.notify();
                          })
                          .child(p.toUpperCase());
                      })
                    )
                )
                .child(
                  neoButton("note-save-btn", "SAVE", t, {
                    solid: true,
                    bg: t.solid,
                    fg: t.solid_foreground,
                    h: 26,
                    size: 10,
                    onClick: (_e, cx) => {
                      const title = view.noteTitleInput.value();
                      const body = view.noteBodyInput.value();
                      if (!title.trim() && !body.trim()) return;
                      cx.spawn(async (cx) => {
                        await addRawNote({ title, body, priority: view.notePriority }, snapshot);
                        view.noteTitleInput.set_value("");
                        view.noteBodyInput.set_value("");
                        await view.reloadAsync();
                        cx.notify();
                      });
                    },
                  })
                )
            )
        )
        // Notes List
        .child(
          v_flex()
            .id("notes-list-scroll")
            .flex_1()
            .min_h(0)
            .gap(8)
            .overflow_y_scrollbar()
            .when(notes.length === 0, (el) =>
              el.child(div().text_size(11).text_color(t.dim).p(6).child("No raw notes yet. Add one above or run /notes add in terminal."))
            )
            .children(
              notes.map((n) => {
                const sm = statusMeta(n.status, t);
                const linkedDisc = discs.find((d) => d.id === n.discussion_id || d.note_id === n.id || d.id === n.id);
                const discId = linkedDisc?.id ?? n.discussion_id ?? null;
                return neoCard(t, { pad: 9, gap: 5, radius: 10, borderColor: linkedDisc?.status === "awaiting_user" ? t.blocked : t.border })
                  .child(
                    h_flex()
                      .items_center()
                      .justify_between()
                      .child(
                        h_flex()
                          .gap(5)
                          .items_center()
                          .child(neoBadge(n.id, t.raised, t.foreground, { border: t.border, h: 16, px: 5, size: 8.5 }))
                          .child(neoBadge(linkedDisc?.status === "awaiting_user" ? "CHOOSE" : sm.label, linkedDisc?.status === "awaiting_user" ? t.blocked : sm.color, sm.ink, { h: 16, px: 5, size: 8 }))
                      )
                      .child(
                        div()
                          .id(`del-note-${n.id}`)
                          .cursor_pointer()
                          .tooltip("Delete note")
                          .on_click(() => deleteNote(n.id, snapshot))
                          .child(icon("x", 11, t.dim))
                      )
                  )
                  .child(div().text_size(11.5).font_bold().text_color(t.foreground).child(n.title))
                  .child(div().text_size(10.5).text_color(t.muted).child(n.body))
                  .child(
                    h_flex()
                      .justify_end()
                      .gap(5)
                      .pt(2)
                      .when(n.status === "raw" && !discId, (el) =>
                        el.child(
                          neoButton(`ndisc-${n.id}`, "SEND TO /DISCUSS", t, {
                            solid: true,
                            bg: t.accent,
                            fg: "#0b0c12",
                            h: 23,
                            size: 9,
                            onClick: () => triggerDiscussForNote(n, snapshot, merged),
                          })
                        )
                      )
                      .when(n.status === "discussing" && !discId, (el) =>
                        el
                          .child(
                            neoButton(`nreset-${n.id}`, "RESET", t, {
                              h: 23,
                              px: 8,
                              size: 9,
                              tooltip: "Kembalikan status note ke RAW",
                              onClick: () => resetNoteToRaw(n.id, snapshot),
                            })
                          )
                          .child(
                            neoButton(`nretry-${n.id}`, "RETRY /DISCUSS", t, {
                              solid: true,
                              bg: t.blocked,
                              fg: "#0b0c12",
                              icon: "refresh",
                              iconSize: 10,
                              h: 23,
                              size: 9,
                              tooltip: "Kirim ulang note ini ke Analyst /discuss",
                              onClick: () => triggerDiscussForNote(n, snapshot, merged),
                            })
                          )
                      )
                      .when(Boolean(discId), (el) =>
                        el
                          .child(
                            neoButton(`nretry2-${n.id}`, "RETRY", t, {
                              icon: "refresh",
                              iconSize: 10,
                              h: 22,
                              px: 7,
                              size: 8.5,
                              tooltip: "Jalankan ulang /discuss jika belum lengkap",
                              onClick: () => triggerDiscussForNote(n, snapshot, merged),
                            })
                          )
                          .child(
                            neoButton(`nview-${n.id}`, `PICK OPTIONS (${discId})`, t, {
                              solid: linkedDisc?.status === "awaiting_user",
                              bg: linkedDisc?.status === "awaiting_user" ? t.blocked : t.raised,
                              fg: linkedDisc?.status === "awaiting_user" ? "#0b0c12" : t.foreground,
                              h: 22,
                              size: 8.5,
                              onClick: () => setShared(SELECTED_DISC_KEY, discId),
                            })
                          )
                      )
                  );
              })
            )
        )
    )
    // RIGHT: Discussion Options Picker (Interactive A / B / C Cards)
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .h_full()
        .min_h(0)
        .gap(10)
        .child(
          h_flex()
            .flex_none()
            .items_center()
            .justify_between()
            .gap(8)
            .child(
              h_flex()
                .items_center()
                .gap(7)
                .child(icon("bolt", 15, t.blocked))
                .child(div().text_size(13).font_bold().text_color(t.foreground).child("DISCUSS OPTION PICKER"))
                .child(
                  neoButton("disc-model-btn", shortModelLabel(getModelConfig().discuss), t, {
                    icon: "cpu",
                    iconSize: 11,
                    h: 24,
                    px: 8,
                    size: 9.5,
                    tooltip: "Switch model used for /discuss & /improvements",
                    onClick: () =>
                      openOverlay({ mod: "imdo-harness", kind: "dialog", width: 470, height: 470, props: { role: "dialog", kind: "pick_model", scope: "discuss" } }),
                  })
                )
            )
            .child(
              h_flex()
                .gap(5)
                .children(
                  discs.map((d) => {
                    const active = selectedDisc?.id === d.id;
                    return neoButton(`dsel-${d.id}`, `${d.id} · ${d.status === "decided" ? "OK" : "PICK"}`, t, {
                      solid: active,
                      bg: active ? t.blocked : t.raised,
                      fg: active ? "#0b0c12" : t.muted,
                      h: 24,
                      px: 8,
                      size: 9.5,
                      onClick: () => setShared(SELECTED_DISC_KEY, d.id),
                    });
                  })
                )
            )
        )
        .child(
          v_flex()
            .id("disc-options-scroll")
            .flex_1()
            .min_h(0)
            .gap(10)
            .overflow_y_scrollbar()
            .when(!selectedDisc, (el) =>
              el.child(
                neoCard(t, { pad: 20, gap: 8 })
                  .child(div().text_size(13).font_bold().text_color(t.foreground).child("No active discussions yet"))
                  .child(
                    div()
                      .text_size(11.5)
                      .text_color(t.muted)
                      .child("Add a raw note on the left and click SEND TO /DISCUSS. The Analyst worker writes structured A/B/C options to .imdo/discussions.json so you can click your choices right here before generating /improvements.")
                  )
              )
            )
            .when(Boolean(selectedDisc), (el) => {
              const d = selectedDisc;
              const qs = d.questions ?? [];
              const answered = qs.filter((q) => Boolean(q.selected)).length;
              const ready = qs.length > 0 && answered === qs.length;

              return el
                .child(
                  neoCard(t, { pad: 12, gap: 6, borderColor: ready ? t.done : t.blocked })
                    .child(
                      h_flex()
                        .items_center()
                        .justify_between()
                        .child(
                          h_flex()
                            .items_center()
                            .gap(7)
                            .child(neoBadge(d.id, t.accent, "#0b0c12", { h: 18, px: 6, size: 9.5 }))
                            .child(div().text_size(13).font_bold().text_color(t.foreground).child(d.topic))
                        )
                        .child(neoBadge(`${answered}/${qs.length} PICKED`, ready ? t.done : t.blocked, "#0b0c12", { h: 18, px: 6, size: 9 }))
                    )
                    .child(div().text_size(11).text_color(t.muted).child(d.summary || ""))
                    .child(
                      h_flex()
                        .justify_end()
                        .gap(6)
                        .pt(4)
                        .when(!ready, (r) =>
                          r.child(
                            neoButton("disc-pick-all-rec", "PICK ALL RECOMMENDED", t, {
                              h: 30,
                              size: 9.5,
                              onClick: () => pickAllRecommended(d.id, snapshot),
                            })
                          )
                        )
                        .child(
                          neoButton("disc-gen-imp", ready ? "GENERATE /IMPROVEMENTS" : "USE RECOMMENDED & PLAN", t, {
                            solid: true,
                            bg: ready ? t.done : t.accent,
                            fg: "#0b0c12",
                            icon: "bolt",
                            h: 30,
                            size: 10.5,
                            onClick: () => triggerImprovementsForDiscussion(d, snapshot, merged),
                          })
                        )
                    )
                )
                .children(
                  qs.map((q) =>
                    neoCard(t, { pad: 11, gap: 8, borderColor: q.selected ? t.done : t.border })
                      .child(
                        v_flex()
                          .gap(3)
                          .child(
                            h_flex()
                              .items_center()
                              .gap(6)
                              .child(neoBadge(q.id, q.selected ? t.done : t.raised, q.selected ? "#0b0c12" : t.accent, { border: q.selected ? "#05060a" : t.accent, h: 17, px: 5, size: 9 }))
                              .when(Boolean(q.title), (r) => r.child(div().text_size(12).font_bold().text_color(t.foreground).child(q.title)))
                          )
                          .when(Boolean(q.prompt && q.prompt !== q.title), (r) =>
                            r.child(div().text_size(11.5).font_semibold().text_color(t.foreground).child(q.prompt))
                          )
                          .when(Boolean(q.context), (r) =>
                            r.child(
                              div()
                                .px(8)
                                .py(5)
                                .rounded(7)
                                .bg(t.canvas)
                                .border_1()
                                .border_color(t.border)
                                .text_size(10)
                                .text_color(t.muted)
                                .child(q.context)
                            )
                          )
                          .when(Boolean(q.technical_note), (r) =>
                            r.child(
                              div()
                                .px(8)
                                .py(4)
                                .rounded(6)
                                .bg(t.raised)
                                .text_size(9)
                                .text_color(t.dim)
                                .child(`Catatan teknis: ${q.technical_note}`)
                            )
                          )
                      )
                      .child(
                        v_flex()
                          .gap(6)
                          .children(
                            (q.options ?? []).map((opt) => {
                              const picked = q.selected === opt.key;
                              return h_flex()
                                .id(`opt-${d.id}-${q.id}-${opt.key}`)
                                .p(9)
                                .gap(10)
                                .rounded(10)
                                .bg(picked ? "#1c2b0d" : t.canvas)
                                .border_t_2()
                                .border_l_2()
                                .border_r(3)
                                .border_b(4)
                                .border_color(picked ? t.done : opt.recommended ? t.accent : t.border)
                                .items_center()
                                .cursor_pointer()
                                .hover((s) => s.bg(picked ? "#233611" : t.hover))
                                .on_click(() => selectDiscussionOption(d.id, q.id, opt.key, snapshot))
                                .child(
                                  h_flex()
                                    .size(26)
                                    .flex_none()
                                    .rounded(7)
                                    .bg(picked ? t.done : t.raised)
                                    .border_1()
                                    .border_color(picked ? "#05060a" : t.border)
                                    .items_center()
                                    .justify_center()
                                    .text_size(11.5)
                                    .font_bold()
                                    .text_color(picked ? "#0b0c12" : t.foreground)
                                    .child(picked ? "✓" : opt.key)
                                )
                                .child(
                                  v_flex()
                                    .flex_1()
                                    .min_w_0()
                                    .gap(2)
                                    .child(
                                      h_flex()
                                        .items_center()
                                        .gap(6)
                                        .child(div().text_size(11.5).font_bold().text_color(t.foreground).child(opt.label))
                                        .when(Boolean(opt.recommended), (r) => r.child(neoBadge("REC", t.accent, "#0b0c12", { h: 15, px: 4, size: 8 })))
                                    )
                                    .child(div().text_size(10.5).text_color(t.muted).child(opt.description || ""))
                                    .when(Boolean(opt.pros || opt.cons), (r) =>
                                      r.child(
                                        div()
                                          .text_size(9.5)
                                          .text_color(t.dim)
                                          .child(`+ ${opt.pros || "-"}   |   - ${opt.cons || "-"}`)
                                      )
                                    )
                                );
                            })
                          )
                      )
                  )
                );
            })
        )
    );
}
