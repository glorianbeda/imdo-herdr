import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared, setShared, openOverlay } from "herdr";
import { icon, neoCard, neoButton, neoBadge, statusMeta } from "./ui.js";
import { SELECTED_DISC_KEY } from "./state.js";
import { getModelConfig, shortModelLabel } from "./quota.js";
import { deleteNote, resetNoteToRaw, clearReleasedNotes, openAttachmentLocal, selectDiscussionOption, pickAllRecommended, triggerDiscussForNote, triggerImprovementsForDiscussion, switchCenterView } from "./actions.js";

export function renderDiscussView(view, t) {
  const snapshot = view.snapshot;
  const merged = view.mergedWorkers;
  const notes = snapshot?.notes ?? [];
  const discs = snapshot?.discussions ?? [];
  const selId = shared(SELECTED_DISC_KEY);
  const selectedNote = notes.find((n) => n.id === selId) ?? null;
  const selectedDisc =
    discs.find((d) => d.id === selId || d.note_id === selId) ??
    (!selectedNote ? discs[0] : null) ??
    null;

  // Build ordered navigation list of notes/discussions that have or need answers.
  const navEntries = [];
  const seenNav = new Set();
  for (const d of discs) {
    seenNav.add(d.id);
    if (d.note_id) seenNav.add(d.note_id);
    const qs = d.questions ?? [];
    const unanswered = qs.filter((q) => !q.selected).length;
    navEntries.push({
      id: d.id,
      label: d.id,
      status: d.status,
      unanswered,
      total: qs.length,
      kind: "disc",
    });
  }
  for (const n of notes) {
    if (seenNav.has(n.id) || (n.discussion_id && seenNav.has(n.discussion_id))) continue;
    if (n.status === "discussing" || n.status === "raw") {
      navEntries.push({
        id: n.id,
        label: n.id,
        status: n.status,
        unanswered: 0,
        total: 0,
        kind: "note",
      });
    }
  }
  const activeNavId = selectedDisc?.id ?? selectedNote?.id ?? navEntries[0]?.id ?? null;
  const activeNavIdx = navEntries.findIndex((e) => e.id === activeNavId);
  const awaitingCount = discs.filter((d) => (d.questions ?? []).some((q) => !q.selected)).length;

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
        .child(
          h_flex()
            .gap(5)
            .child(
              neoButton("notes-open-composer", "TAMBAH NOTE BARU", t, {
                solid: true,
                bg: t.solid,
                fg: t.solid_foreground,
                icon: "plus",
                h: 34,
                size: 11,
                onClick: () =>
                  openOverlay({
                    mod: "imdo-harness",
                    kind: "dialog",
                    modal: true,
                    width: 0.84,
                    height: 0.78,
                    props: { role: "dialog", kind: "add_note" },
                  }),
              }).flex_1()
            )
            .when(notes.some((n) => n.status === "done" || n.status === "planned"), (el) =>
              el.child(
                neoButton("notes-clear-done", "CLEAR", t, {
                  h: 34,
                  px: 9,
                  size: 9.5,
                  tooltip: "Bersihkan notes & diskusi yang sudah planned/done (note raw tetap aman)",
                  onClick: () => clearReleasedNotes(snapshot, { reason: "Manual clear" }),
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
                const qs = linkedDisc?.questions ?? [];
                const answeredN = qs.filter((q) => Boolean(q.selected)).length;
                const unansweredN = qs.length - answeredN;
                const isPlanned = linkedDisc?.status === "planned" || n.status === "planned" || n.status === "done";
                const needsAnswer = Boolean(linkedDisc && !isPlanned && unansweredN > 0);
                const isDecided = Boolean(linkedDisc && !isPlanned && qs.length > 0 && unansweredN === 0);
                const isSelected = activeNavId === n.id || (discId && activeNavId === discId);
                const cardBorder = isSelected
                  ? "#ffffff"
                  : isPlanned
                    ? t.border
                    : needsAnswer
                      ? t.blocked
                      : isDecided
                        ? t.done
                        : n.status === "discussing"
                          ? t.working
                          : t.border;
                return neoCard(t, {
                  pad: 9,
                  gap: 5,
                  radius: 10,
                  bg: isSelected ? (t.selected ?? "#252142") : t.surface,
                  borderColor: cardBorder,
                })
                  .id(`note-card-${n.id}`)
                  .cursor_pointer()
                  .on_click(() => setShared(SELECTED_DISC_KEY, discId ?? n.id))
                  .child(
                    h_flex()
                      .items_center()
                      .justify_between()
                      .gap(5)
                      .child(
                        h_flex()
                          .gap(5)
                          .items_center()
                          .flex_wrap()
                          .when(needsAnswer, (el) =>
                            el.child(div().size(8).rounded_full().flex_none().bg(t.blocked).loop("opacity", { from: 0.35, to: 1, period: 850 }))
                          )
                          .when(!needsAnswer && n.status === "discussing", (el) =>
                            el.child(div().size(7).rounded_full().flex_none().bg(t.working).loop("opacity", { from: 0.35, to: 1, period: 950 }))
                          )
                          .child(neoBadge(n.id, t.raised, t.foreground, { border: t.border, h: 16, px: 5, size: 8.5 }))
                          .when(isPlanned, (el) =>
                            el.child(neoBadge(n.status === "done" ? "SELESAI" : "JADI TASKS", t.raised, t.done, { border: t.done, h: 16, px: 5, size: 8 }))
                          )
                          .when(needsAnswer, (el) =>
                            el.child(neoBadge(`PERLU JAWAB (${unansweredN})`, t.blocked, "#0b0c12", { h: 16, px: 5, size: 8 }))
                          )
                          .when(isDecided, (el) =>
                            el.child(neoBadge("SIAP KIRIM", t.done, "#0b0c12", { h: 16, px: 5, size: 8 }))
                          )
                          .when(!linkedDisc && !isPlanned, (el) =>
                            el.child(neoBadge(n.status === "discussing" ? "MENUNGGU" : sm.label, n.status === "discussing" ? t.working : sm.color, sm.ink, { h: 16, px: 5, size: 8 }))
                          )
                      )
                      .child(
                        div()
                          .id(`del-note-${n.id}`)
                          .cursor_pointer()
                          .tooltip("Delete note")
                          .on_click((_e, cx) => {
                            cx.stop_propagation();
                            deleteNote(n.id, snapshot);
                          })
                          .child(icon("x", 11, t.dim))
                      )
                  )
                  .child(div().text_size(11.5).font_bold().text_color(t.foreground).child(n.title))
                  .child(div().text_size(10.5).text_color(t.muted).child(n.body))
                  .when(Array.isArray(n.attachments) && n.attachments.length > 0, (el) =>
                    el.child(
                      h_flex()
                        .gap(4)
                        .flex_wrap()
                        .children(
                          n.attachments.map((att, ai) =>
                            h_flex()
                              .id(`natt-${n.id}-${ai}`)
                              .px(6)
                              .h(18)
                              .gap(4)
                              .items_center()
                              .rounded(5)
                              .bg(t.canvas)
                              .border_1()
                              .border_color(att.remote ? t.done : t.border)
                              .cursor_pointer()
                              .on_click((_e, cx) => {
                                cx.stop_propagation();
                                openAttachmentLocal(att);
                              })
                              .child(div().text_size(8).font_bold().text_color(att.remote ? t.done : t.accent).child(att.remote ? "VPS" : "IMG"))
                              .child(div().text_size(8.5).text_color(t.muted).max_w(130).truncate().child(att.name || "image"))
                          )
                        )
                    )
                  )
                  .child(
                    h_flex()
                      .justify_end()
                      .gap(5)
                      .pt(2)
                      .when(n.status === "raw" && !discId, (el) =>
                        el
                          .child(
                            neoButton(`nedit-${n.id}`, "EDIT", t, {
                              h: 23,
                              px: 9,
                              size: 9,
                              tooltip: `Edit catatan mentah ${n.id}`,
                              onClick: (_e, cx) => {
                                cx.stop_propagation();
                                openOverlay({
                                  mod: "imdo-harness",
                                  kind: "dialog",
                                  modal: true,
                                  width: 0.84,
                                  height: 0.78,
                                  props: { role: "dialog", kind: "edit_note", note: n },
                                });
                              },
                            })
                          )
                          .child(
                            neoButton(`ndisc-${n.id}`, "SEND TO /DISCUSS", t, {
                              solid: true,
                              bg: t.accent,
                              fg: "#0b0c12",
                              h: 23,
                              size: 9,
                              onClick: (_e, cx) => {
                                cx.stop_propagation();
                                triggerDiscussForNote(n, snapshot, merged);
                              },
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
                              onClick: (_e, cx) => {
                                cx.stop_propagation();
                                resetNoteToRaw(n.id, snapshot);
                              },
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
                              onClick: (_e, cx) => {
                                cx.stop_propagation();
                                triggerDiscussForNote(n, snapshot, merged);
                              },
                            })
                          )
                      )
                      .when(Boolean(discId), (el) =>
                        el
                          .flex_wrap()
                          .child(
                            neoButton(`nedit2-${n.id}`, "EDIT", t, {
                              h: 22,
                              px: 7,
                              size: 8.5,
                              tooltip: `Edit teks atau gambar note ${n.id}`,
                              onClick: (_e, cx) => {
                                cx.stop_propagation();
                                openOverlay({
                                  mod: "imdo-harness",
                                  kind: "dialog",
                                  modal: true,
                                  width: 0.84,
                                  height: 0.78,
                                  props: { role: "dialog", kind: "edit_note", note: n },
                                });
                              },
                            })
                          )
                          .child(
                            neoButton(`nroll-${n.id}`, "ROLLBACK", t, {
                              h: 22,
                              px: 7,
                              size: 8.5,
                              tooltip: `Rollback ${n.id} ke RAW & hapus diskusi lama agar bisa diedit lalu /discuss ulang`,
                              onClick: (_e, cx) => {
                                cx.stop_propagation();
                                resetNoteToRaw(n.id, snapshot);
                              },
                            })
                          )
                          .child(
                            neoButton(`nretry2-${n.id}`, "RETRY", t, {
                              icon: "refresh",
                              iconSize: 10,
                              h: 22,
                              px: 7,
                              size: 8.5,
                              tooltip: "Jalankan ulang /discuss jika belum lengkap",
                              onClick: (_e, cx) => {
                                cx.stop_propagation();
                                triggerDiscussForNote(n, snapshot, merged);
                              },
                            })
                          )
                          .when(isPlanned, (r) =>
                            r.child(
                              neoButton(`nkanban-${n.id}`, "LIHAT KANBAN", t, {
                                icon: "kanban",
                                iconSize: 10,
                                h: 22,
                                px: 8,
                                size: 8.5,
                                onClick: (_e, cx) => {
                                  cx.stop_propagation();
                                  switchCenterView("kanban-view");
                                },
                              })
                            )
                          )
                          .when(!isPlanned && isDecided, (r) =>
                            r.child(
                              neoButton(`nsend-${n.id}`, "KIRIM /IMPROVEMENTS", t, {
                                solid: true,
                                bg: t.done,
                                fg: "#0b0c12",
                                icon: "bolt",
                                iconSize: 10,
                                h: 22,
                                px: 8,
                                size: 8.5,
                                onClick: (_e, cx) => {
                                  cx.stop_propagation();
                                  triggerImprovementsForDiscussion(linkedDisc, snapshot, merged);
                                },
                              })
                            )
                          )
                          .when(!isPlanned && !isDecided, (r) =>
                            r.child(
                              neoButton(`nview-${n.id}`, `JAWAB (${answeredN}/${qs.length})`, t, {
                                solid: true,
                                bg: t.blocked,
                                fg: "#0b0c12",
                                h: 22,
                                size: 8.5,
                                onClick: (_e, cx) => {
                                  cx.stop_propagation();
                                  setShared(SELECTED_DISC_KEY, discId);
                                },
                              })
                            )
                          )
                      )
                  );
              })
            )
        )
    )
    // RIGHT: Discussion Options Picker (Switcher Bar + Scrollable Questions + Sticky Submit Bar!)
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .h_full()
        .min_h(0)
        .gap(9)
        // Header + Model Picker + Prev/Next Navigation Pills
        .child(
          v_flex()
            .flex_none()
            .gap(6)
            .child(
              h_flex()
                .items_center()
                .justify_between()
                .gap(8)
                .child(
                  h_flex()
                    .items_center()
                    .gap(7)
                    .child(icon("bolt", 15, t.blocked))
                    .child(div().text_size(13).font_bold().text_color(t.foreground).child("DISCUSS OPTION PICKER"))
                    .when(awaitingCount > 0, (el) =>
                      el.child(neoBadge(`${awaitingCount} PERLU JAWAB`, t.blocked, "#0b0c12", { h: 18, px: 6, size: 8.5 }))
                    )
                )
                .child(
                  h_flex()
                    .gap(5)
                    .items_center()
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
            )
            // Pinned Switcher between ALL notes & discussions
            .when(navEntries.length > 0, (el) =>
              el.child(
                h_flex()
                  .gap(5)
                  .items_center()
                  .overflow_x_scroll()
                  .when(navEntries.length > 1, (r) =>
                    r.child(
                      neoButton("disc-prev", "<", t, {
                        h: 24,
                        px: 7,
                        size: 10,
                        tooltip: "Note sebelumnya",
                        onClick: () => {
                          const prevIdx = activeNavIdx > 0 ? activeNavIdx - 1 : navEntries.length - 1;
                          setShared(SELECTED_DISC_KEY, navEntries[prevIdx].id);
                        },
                      })
                    )
                  )
                  .children(
                    navEntries.map((entry) => {
                      const active = entry.id === activeNavId;
                      const badgeText =
                        entry.kind === "disc"
                          ? entry.unanswered > 0
                            ? `${entry.label} · ${entry.unanswered}!`
                            : `${entry.label} · OK`
                          : entry.status === "discussing"
                            ? `${entry.label} · WAIT`
                            : entry.label;
                      const pillBg = active
                        ? entry.unanswered > 0
                          ? t.blocked
                          : entry.kind === "disc"
                            ? t.done
                            : t.accent
                        : t.raised;
                      const pillFg = active ? "#0b0c12" : entry.unanswered > 0 ? t.blocked : t.muted;
                      return neoButton(`dsel-${entry.id}`, badgeText, t, {
                        solid: active,
                        bg: pillBg,
                        fg: pillFg,
                        border: active ? "#05060a" : entry.unanswered > 0 ? t.blocked : t.border,
                        h: 24,
                        px: 8,
                        size: 9,
                        onClick: () => setShared(SELECTED_DISC_KEY, entry.id),
                      });
                    })
                  )
                  .when(navEntries.length > 1, (r) =>
                    r.child(
                      neoButton("disc-next", ">", t, {
                        h: 24,
                        px: 7,
                        size: 10,
                        tooltip: "Note berikutnya",
                        onClick: () => {
                          const nextIdx = activeNavIdx >= 0 && activeNavIdx < navEntries.length - 1 ? activeNavIdx + 1 : 0;
                          setShared(SELECTED_DISC_KEY, navEntries[nextIdx].id);
                        },
                      })
                    )
                  )
              )
            )
        )
        // Scrollable Questions / Waiting State
        .child(
          v_flex()
            .id("disc-options-scroll")
            .flex_1()
            .min_h(0)
            .gap(10)
            .overflow_y_scrollbar()
            .when(!selectedDisc && Boolean(selectedNote), (el) =>
              el.child(
                neoCard(t, { pad: 18, gap: 10, borderColor: selectedNote.status === "discussing" ? t.working : t.border })
                  .child(
                    h_flex()
                      .items_center()
                      .gap(7)
                      .child(neoBadge(selectedNote.id, t.accent, "#0b0c12", { h: 18, px: 6, size: 9.5 }))
                      .child(div().text_size(13).font_bold().text_color(t.foreground).child(selectedNote.title))
                  )
                  .child(div().text_size(11).text_color(t.muted).child(selectedNote.body))
                  .child(
                    div()
                      .p(10)
                      .rounded(8)
                      .bg(t.canvas)
                      .border_1()
                      .border_color(t.border)
                      .text_size(11)
                      .text_color(selectedNote.status === "discussing" ? t.working : t.dim)
                      .child(
                        selectedNote.status === "discussing"
                          ? "Note ini belum memiliki daftar pertanyaan/opsi di .imdo/discussions.json. Jika sesi terputus atau belum selesai, klik RETRY /DISCUSS di bawah."
                          : "Note ini masih RAW. Klik SEND TO /DISCUSS agar Analyst membuat pertanyaan & opsi A/B/C yang bisa kamu pilih."
                      )
                  )
                  .child(
                    h_flex()
                      .gap(8)
                      .when(selectedNote.status === "raw", (el) =>
                        el.child(
                          neoButton("sel-note-edit", "EDIT NOTE", t, {
                            h: 30,
                            px: 12,
                            size: 10,
                            onClick: () =>
                              openOverlay({
                                mod: "imdo-harness",
                                kind: "dialog",
                                modal: true,
                                width: 0.84,
                                height: 0.78,
                                props: { role: "dialog", kind: "edit_note", note: selectedNote },
                              }),
                          })
                        )
                      )
                      .child(
                        neoButton("sel-note-go-disc", selectedNote.status === "discussing" ? "RETRY /DISCUSS" : "SEND TO /DISCUSS", t, {
                          solid: true,
                          bg: selectedNote.status === "discussing" ? t.blocked : t.accent,
                          fg: "#0b0c12",
                          icon: selectedNote.status === "discussing" ? "refresh" : "bolt",
                          h: 30,
                          size: 10,
                          onClick: () => triggerDiscussForNote(selectedNote, snapshot, merged),
                        })
                      )
                  )
              )
            )
            .when(!selectedDisc && !selectedNote, (el) =>
              el.child(
                neoCard(t, { pad: 20, gap: 8 })
                  .child(div().text_size(13).font_bold().text_color(t.foreground).child("No active discussions yet"))
                  .child(
                    div()
                      .text_size(11.5)
                      .text_color(t.muted)
                      .child("Add a raw note on the left and click SEND TO /DISCUSS. The Analyst worker writes plain-language A/B/C options to .imdo/discussions.json so you can click your choices right here before sending to /improvements.")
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
                  neoCard(t, { pad: 11, gap: 5, borderColor: ready ? t.done : t.blocked })
                    .child(
                      h_flex()
                        .items_center()
                        .justify_between()
                        .child(
                          h_flex()
                            .items_center()
                            .gap(7)
                            .min_w_0()
                            .child(neoBadge(d.id, t.accent, "#0b0c12", { h: 18, px: 6, size: 9.5 }))
                            .child(div().text_size(12.5).font_bold().text_color(t.foreground).truncate().child(d.topic))
                        )
                        .child(
                          h_flex()
                            .gap(5)
                            .items_center()
                            .flex_none()
                            .when(Boolean(d.note_id || notes.some((x) => x.id === d.id)), (r) =>
                              r.child(
                                neoButton(`droll-${d.id}`, "ROLLBACK", t, {
                                  h: 20,
                                  px: 7,
                                  size: 8,
                                  tooltip: `Rollback ${d.note_id || d.id} ke RAW untuk diedit & /discuss ulang`,
                                  onClick: () => resetNoteToRaw(d.note_id || d.id, snapshot),
                                })
                              )
                            )
                            .child(neoBadge(`${answered}/${qs.length} DIJAWAB`, ready ? t.done : t.blocked, "#0b0c12", { h: 18, px: 6, size: 8.5 }))
                        )
                    )
                    .child(div().text_size(10.5).text_color(t.muted).child(d.summary || ""))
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
        // STICKY BOTTOM SUBMIT BAR (always visible even when scrolled!)
        .when(Boolean(selectedDisc), (el) => {
          const d = selectedDisc;
          const qs = d.questions ?? [];
          const answered = qs.filter((q) => Boolean(q.selected)).length;
          const isPlanned = d.status === "planned";
          const ready = !isPlanned && qs.length > 0 && answered === qs.length;
          return el.child(
            h_flex()
              .flex_none()
              .px(10)
              .py(8)
              .rounded(11)
              .bg(t.surface)
              .border_t_2()
              .border_l_2()
              .border_r(3)
              .border_b(4)
              .border_color(isPlanned ? t.border : ready ? t.done : t.blocked)
              .items_center()
              .justify_between()
              .gap(8)
              .child(
                h_flex()
                  .items_center()
                  .gap(6)
                  .min_w_0()
                  .child(neoBadge(`${d.id}`, isPlanned ? t.raised : ready ? t.done : t.blocked, isPlanned ? t.done : "#0b0c12", { border: isPlanned ? t.done : "#05060a", h: 18, px: 6, size: 9 }))
                  .child(
                    div()
                      .text_size(10.5)
                      .font_bold()
                      .text_color(isPlanned ? t.done : ready ? t.done : t.foreground)
                      .truncate()
                      .child(
                        isPlanned
                          ? "Sudah dikirim & jadi tasks di Kanban!"
                          : ready
                            ? `Semua ${qs.length} jawaban siap dikirim!`
                            : `${answered}/${qs.length} pertanyaan terjawab`
                      )
                  )
              )
              .child(
                h_flex()
                  .gap(6)
                  .flex_none()
                  .when(isPlanned, (r) =>
                    r.child(
                      neoButton("disc-go-kanban", "LIHAT KANBAN", t, {
                        solid: true,
                        bg: t.done,
                        fg: "#0b0c12",
                        icon: "kanban",
                        h: 28,
                        px: 10,
                        size: 9.5,
                        onClick: () => switchCenterView("kanban-view"),
                      })
                    )
                  )
                  .when(!isPlanned && !ready, (r) =>
                    r.child(
                      neoButton("disc-pick-all-rec", "PILIH SEMUA REC", t, {
                        h: 28,
                        px: 9,
                        size: 9.5,
                        onClick: () => pickAllRecommended(d.id, snapshot),
                      })
                    )
                  )
                  .when(!isPlanned, (r) =>
                    r.child(
                      neoButton("disc-gen-imp", ready ? "KIRIM HASIL → /IMPROVEMENTS" : "PAKAI REC & /IMPROVEMENTS", t, {
                        solid: true,
                        bg: ready ? t.done : t.accent,
                        fg: "#0b0c12",
                        icon: "bolt",
                        h: 28,
                        px: 10,
                        size: 9.5,
                        onClick: () => triggerImprovementsForDiscussion(d, snapshot, merged),
                      })
                    )
                  )
              )
          );
        })
    );
}
