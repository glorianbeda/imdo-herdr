import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Textarea } from "gpui-base";
import { closeOverlay, props } from "herdr";
import { neoButton, neoBadge } from "./ui.js";
import { addRawNote, addWorker } from "./actions.js";

export function renderDialog(view, t) {
  const p = props();
  const kind = p?.kind ?? "add_note";
  const close = () => p?.overlay && closeOverlay(p.overlay);

  if (kind === "add_worker") {
    const tracks = [
      { id: "A", label: "A · FE", col: "#22d3ee" },
      { id: "B", label: "B · BE", col: "#facc15" },
      { id: "C", label: "C · VER", col: "#fb7185" },
      { id: "discuss", label: "ANALYST", col: "#a78bfa" },
      { id: "deploy", label: "DEPLOY", col: "#a3e635" },
    ];
    return v_flex()
      .size_full()
      .bg(t.surface)
      .p(16)
      .gap(12)
      .child(
        h_flex()
          .items_center()
          .justify_between()
          .child(div().text_size(14).font_bold().text_color(t.foreground).child("ADD WORKER AGENT"))
          .child(neoBadge("IMDO", t.accent, "#0b0c12"))
      )
      .child(
        v_flex()
          .gap(4)
          .child(div().text_size(10).font_bold().text_color(t.muted).child("AGENT NAME"))
          .child(div().rounded(9).bg(t.canvas).border_2().border_color(t.input).px(9).py(6).text_size(12).text_color(t.foreground).child(Input.new(view.dlgName)))
      )
      .child(
        v_flex()
          .gap(4)
          .child(div().text_size(10).font_bold().text_color(t.muted).child("ROLE LABEL"))
          .child(div().rounded(9).bg(t.canvas).border_2().border_color(t.input).px(9).py(6).text_size(12).text_color(t.foreground).child(Input.new(view.dlgRole)))
      )
      .child(
        v_flex()
          .gap(5)
          .child(div().text_size(10).font_bold().text_color(t.muted).child("TRACK"))
          .child(
            h_flex()
              .gap(5)
              .children(
                tracks.map((tr) => {
                  const active = view.dlgTrack === tr.id;
                  return div()
                    .id(`dlg-tr-${tr.id}`)
                    .flex_1()
                    .h(28)
                    .rounded(8)
                    .flex()
                    .items_center()
                    .justify_center()
                    .bg(active ? tr.col : t.raised)
                    .border_2()
                    .border_color(active ? "#05060a" : t.border)
                    .text_size(9.5)
                    .font_bold()
                    .text_color(active ? "#0b0c12" : t.muted)
                    .cursor_pointer()
                    .on_click((_e, cx) => {
                      view.dlgTrack = tr.id;
                      cx.notify();
                    })
                    .child(tr.label);
                })
              )
          )
      )
      .child(
        h_flex()
          .justify_end()
          .gap(8)
          .pt(4)
          .child(neoButton("dlg-cancel", "CANCEL", t, { h: 30, onClick: close }))
          .child(
            neoButton("dlg-submit-worker", "ADD WORKER", t, {
              solid: true,
              bg: t.solid,
              fg: t.solid_foreground,
              h: 30,
              onClick: (_e, cx) => {
                const name = view.dlgName.value().trim();
                if (!name) return;
                const label = view.dlgRole.value().trim();
                cx.spawn(async () => {
                  await addWorker({ name, label, track: view.dlgTrack }, view.snapshot);
                  close();
                });
              },
            })
          )
      );
  }

  return v_flex()
    .size_full()
    .bg(t.surface)
    .p(16)
    .gap(11)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .child(div().text_size(14).font_bold().text_color(t.foreground).child("NEW RAW NOTE"))
        .child(neoBadge("/notes", t.accent, "#0b0c12"))
    )
    .child(
      v_flex()
        .gap(4)
        .child(div().text_size(10).font_bold().text_color(t.muted).child("TITLE"))
        .child(div().rounded(9).bg(t.canvas).border_2().border_color(t.input).px(9).py(6).text_size(12).text_color(t.foreground).child(Input.new(view.noteTitleInput)))
    )
    .child(
      v_flex()
        .gap(4)
        .child(div().text_size(10).font_bold().text_color(t.muted).child("RAW NOTE / IMPROVEMENT DETAIL"))
        .child(div().rounded(9).bg(t.canvas).border_2().border_color(t.input).px(9).py(6).h(90).text_size(11.5).text_color(t.foreground).child(Textarea.new(view.noteBodyInput)))
    )
    .child(
      h_flex()
        .justify_between()
        .items_center()
        .pt(2)
        .child(
          h_flex()
            .gap(5)
            .children(
              ["low", "med", "high"].map((pr) => {
                const active = view.notePriority === pr;
                const col = pr === "high" ? t.unknown : pr === "med" ? t.blocked : t.done;
                return div()
                  .id(`dlg-pr-${pr}`)
                  .px(8)
                  .h(24)
                  .rounded(7)
                  .flex()
                  .items_center()
                  .bg(active ? col : t.raised)
                  .border_1()
                  .border_color(active ? "#05060a" : t.border)
                  .text_size(9.5)
                  .font_bold()
                  .text_color(active ? "#0b0c12" : t.muted)
                  .cursor_pointer()
                  .on_click((_e, cx) => {
                    view.notePriority = pr;
                    cx.notify();
                  })
                  .child(pr.toUpperCase());
              })
            )
        )
        .child(
          h_flex()
            .gap(8)
            .child(neoButton("dlg-cancel-n", "CANCEL", t, { h: 30, onClick: close }))
            .child(
              neoButton("dlg-save-n", "SAVE NOTE", t, {
                solid: true,
                bg: t.solid,
                fg: t.solid_foreground,
                h: 30,
                onClick: (_e, cx) => {
                  const title = view.noteTitleInput.value();
                  const body = view.noteBodyInput.value();
                  if (!title.trim() && !body.trim()) return;
                  cx.spawn(async () => {
                    await addRawNote({ title, body, priority: view.notePriority }, view.snapshot);
                    close();
                  });
                },
              })
            )
        )
    );
}
