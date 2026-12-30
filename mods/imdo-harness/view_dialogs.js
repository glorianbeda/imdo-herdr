import { div } from "gpui-kit";
import { h_flex, v_flex, Input, Textarea } from "gpui-base";
import { closeOverlay, props, machines, spaces, run, exec, pickFolder, setShared, shared, notify } from "herdr";
import { icon, neoButton, neoBadge } from "./ui.js";
import { addRawNote, updateNote, addWorker, updateWorker, removeWorker, saveNoteDraft, clearNoteDraft, clearEditNoteDraft, hasNoteDraft, queueAccountCmd, queueDeployCmd, updateDeployCfg, pickImagesForNote, pasteImageFromClipboard, retryUploadAttachment, openAttachmentLocal } from "./actions.js";
import { CUSTOM_DIR_KEY, bumpRev, machineAlias } from "./state.js";
import { getAvailableModels, getModelConfig, setModelForScope, refreshModels, shortModelLabel, getActiveMachine, getQuota, refreshQuota } from "./quota.js";

function renderSwitchMachine(t, close) {
  const machList = machines();
  const spList = spaces();
  const activeSpace = spList.find((s) => s.active) ?? null;
  const activeMachine = activeSpace?.machine ?? null;

  return v_flex()
    .size_full()
    .min_h(0)
    .bg(t.surface)
    .p(16)
    .gap(11)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .items_center()
            .gap(7)
            .child(icon("server", 15, t.working))
            .child(div().text_size(14).font_bold().text_color(t.foreground).child("SWITCH MACHINE"))
        )
        .child(
          neoButton("dlg-mach-settings", "Manage", t, {
            h: 24,
            px: 8,
            size: 9.5,
            onClick: () => {
              close();
              run("app.settings", { section: "machines" });
            },
          })
        )
    )
    .child(
      v_flex()
        .id("dlg-mach-list")
        .flex_1()
        .min_h(0)
        .gap(7)
        .overflow_y_scrollbar()
        .children(
          machList.map((m) => {
            const name = m.name ?? null;
            const label = name ? machineAlias(name) : "This computer (local)";
            const isCurrent = name === activeMachine;
            const online = m.layout === "ready";
            const statusCol = online ? t.done : m.layout === "loading" ? t.blocked : t.unknown;
            const mSpaces = spList.filter((s) => (s.machine ?? null) === name);

            return v_flex()
              .p(10)
              .gap(6)
              .rounded(11)
              .bg(isCurrent ? (t.selected ?? "#272347") : t.canvas)
              .border_t_2()
              .border_l_2()
              .border_r(3)
              .border_b(4)
              .border_color(isCurrent ? t.accent : t.border)
              .child(
                h_flex()
                  .items_center()
                  .justify_between()
                  .gap(6)
                  .child(
                    h_flex()
                      .items_center()
                      .gap(7)
                      .min_w_0()
                      .child(div().size(8).rounded_full().flex_none().bg(statusCol))
                      .child(div().text_size(12).font_bold().text_color(t.foreground).truncate().child(label))
                  )
                  .child(
                    h_flex()
                      .gap(5)
                      .child(neoBadge(online ? "READY" : m.layout.toUpperCase(), statusCol, "#0b0c12", { h: 17, px: 5, size: 8.5 }))
                      .when(isCurrent, (el) => el.child(neoBadge("ACTIVE", t.accent, "#0b0c12", { h: 17, px: 5, size: 8.5 })))
                  )
              )
              .when(mSpaces.length > 0, (el) =>
                el.child(
                  h_flex()
                    .gap(5)
                    .flex_wrap()
                    .children(
                      mSpaces.map((sp) =>
                        neoButton(`dlg-msp-${sp.id}`, sp.name, t, {
                          solid: sp.active,
                          bg: sp.active ? t.working : t.raised,
                          fg: sp.active ? "#0b0c12" : t.foreground,
                          h: 23,
                          px: 8,
                          size: 9.5,
                          onClick: () => {
                            setShared(CUSTOM_DIR_KEY, "");
                            run("space.select", { id: sp.id });
                            bumpRev();
                            close();
                          },
                        })
                      )
                    )
                )
              )
              .when(online, (el) =>
                el.child(
                  h_flex()
                    .justify_end()
                    .child(
                      neoButton(`dlg-mnew-${name ?? "local"}`, "+ New Space here", t, {
                        h: 22,
                        px: 8,
                        size: 9,
                        onClick: () => {
                          setShared(CUSTOM_DIR_KEY, "");
                          run("space.new", { machine: name ?? "" });
                          bumpRev();
                          close();
                        },
                      })
                    )
                )
              );
          })
        )
    )
    .child(h_flex().justify_end().child(neoButton("dlg-mclose", "CLOSE", t, { h: 28, onClick: close })));
}

async function fetchRemoteDirs(view, targetMachine, targetPath, cx) {
  view.remoteBrowseLoading = true;
  view.remoteBrowseError = "";
  cx.notify();
  try {
    const res = await exec(
      "bash",
      [
        "-c",
        'P="$1"; [ -n "$P" ] && cd "$P" 2>/dev/null || { [ -d /var/www ] && cd /var/www || cd "$HOME"; }; pwd; ls -1Ap 2>/dev/null | grep "/$" | sed "s|/$||" | grep -v "^\\.\\.?$" | head -n 120 || true',
        "_",
        targetPath || "",
      ],
      { on: targetMachine, timeout: 10000 }
    );
    if (typeof res.code === "number" && res.code !== 0) {
      throw new Error((res.stderr || res.stdout || `exit ${res.code}`).trim());
    }
    const lines = String(res.stdout ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
    const resolved = lines[0] || targetPath || "/";
    const dirs = lines.slice(1).filter((d) => d && !d.includes("/"));
    view.remoteBrowsePath = resolved;
    view.remoteBrowseDirs = dirs;
    view.dlgDirInput.set_value(resolved);
  } catch (e) {
    view.remoteBrowseError = String(e?.message ?? e).slice(0, 120);
    view.remoteBrowseDirs = [];
  } finally {
    view.remoteBrowseLoading = false;
    cx.notify();
  }
}

function renderSwitchDir(view, t, close) {
  const spList = spaces();
  const activeSpace = spList.find((s) => s.active) ?? spList[0] ?? null;
  const activeMachine = activeSpace?.machine ?? null;
  const isRemote = Boolean(activeMachine);
  const machLabel = isRemote ? machineAlias(activeMachine) : "LOCAL";
  const curCustom = String(shared(CUSTOM_DIR_KEY) ?? "").trim();
  const browseOpen = isRemote && Boolean(view.remoteBrowseOpen);
  const browsePath = view.remoteBrowsePath || "";
  const browseDirs = Array.isArray(view.remoteBrowseDirs) ? view.remoteBrowseDirs : [];
  const parentPath = browsePath && browsePath !== "/"
    ? (browsePath.replace(/\/+$/, "").split("/").slice(0, -1).join("/") || "/")
    : "/";

  const applySelectedDir = (val) => {
    const clean = String(val ?? "").trim().replace(/\/+$/, "");
    if (!clean) return;
    const matchSp = spList.find(
      (s) => (s.machine ?? null) === activeMachine && String(s.folder ?? "").trim().replace(/\/+$/, "") === clean
    );
    const parts = clean.split("/").filter(Boolean);
    const baseName = parts[parts.length - 1] || clean;
    setShared(CUSTOM_DIR_KEY, "");
    if (matchSp) {
      run("space.select", { id: matchSp.id });
    } else {
      // Open a real Space in that folder (local or remote!) so the terminal prompt actually switches directory too!
      run("space.new", { name: baseName, folder: clean, machine: activeMachine ?? "" });
    }
    bumpRev();
    notify({ title: `Switched to ${baseName} (${machLabel})`, body: clean, level: "success", timeout: 2400 });
    close();
  };

  const openRemoteBrowser = (cx, startPath = "") => {
    view.remoteBrowseOpen = true;
    const initPath = startPath || view.dlgDirInput.value().trim() || curCustom || activeSpace?.folder || "";
    cx.spawn(async (cx) => {
      await fetchRemoteDirs(view, activeMachine, initPath, cx);
    });
  };

  return v_flex()
    .size_full()
    .min_h(0)
    .bg(t.surface)
    .p(16)
    .gap(11)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          h_flex()
            .items_center()
            .gap(7)
            .child(icon("folder", 15, t.blocked))
            .child(div().text_size(14).font_bold().text_color(t.foreground).child("SWITCH DIRECTORY"))
            .child(neoBadge(machLabel, isRemote ? t.working : t.done, "#0b0c12", { h: 17, px: 5, size: 8.5 }))
        )
        .child(
          neoButton("dlg-browse-dir", isRemote ? (browseOpen ? "CLOSE BROWSER" : `BROWSE ${machLabel}`) : "BROWSE...", t, {
            solid: true,
            bg: t.blocked,
            fg: "#0b0c12",
            h: 26,
            size: 9.5,
            tooltip: isRemote
              ? `Jelajahi folder langsung di remote VPS (${machLabel})`
              : "Pilih folder lokal di komputer ini",
            onClick: (_e, cx) => {
              if (isRemote) {
                if (browseOpen) {
                  view.remoteBrowseOpen = false;
                  cx.notify();
                } else {
                  openRemoteBrowser(cx);
                }
                return;
              }
              cx.spawn(async () => {
                const picked = await pickFolder({ prompt: "Select project folder" });
                if (!picked) return;
                setShared(CUSTOM_DIR_KEY, picked);
                bumpRev();
                notify({ title: "Directory switched", body: picked, level: "success", timeout: 2400 });
                close();
              });
            },
          })
        )
    )
    // Custom path input
    .child(
      h_flex()
        .gap(6)
        .items_center()
        .child(
          div()
            .flex_1()
            .min_w_0()
            .rounded(9)
            .bg(t.canvas)
            .border_2()
            .border_color(t.input)
            .px(9)
            .py(5)
            .text_size(11.5)
            .text_color(t.foreground)
            .child(Input.new(view.dlgDirInput))
        )
        .child(
          neoButton("dlg-dir-apply", "SET", t, {
            solid: true,
            bg: t.solid,
            fg: t.solid_foreground,
            h: 30,
            px: 10,
            size: 10,
            onClick: () => {
              const val = view.dlgDirInput.value().trim();
              if (!val) return;
              applySelectedDir(val);
            },
          })
        )
        .child(
          neoButton("dlg-dir-space", "+ SPACE", t, {
            h: 30,
            px: 9,
            size: 9.5,
            tooltip: isRemote
              ? `Buka folder ini sebagai Space remote baru di ${machLabel}`
              : "Open this folder as a new Herdr space",
            onClick: () => {
              const val = view.dlgDirInput.value().trim();
              if (!val) return;
              setShared(CUSTOM_DIR_KEY, "");
              run("space.new", { folder: val, machine: activeMachine ?? "" });
              bumpRev();
              close();
            },
          })
        )
    )
    // Interactive Remote Directory Browser (only when browsing a remote VPS!)
    .when(browseOpen, (el) =>
      el.child(
        v_flex()
          .flex_1()
          .min_h(0)
          .p(9)
          .gap(7)
          .rounded(10)
          .bg(t.canvas)
          .border_2()
          .border_color(t.working)
          .child(
            h_flex()
              .flex_none()
              .items_center()
              .justify_between()
              .gap(5)
              .child(
                h_flex()
                  .gap(4)
                  .items_center()
                  .min_w_0()
                  .flex_1()
                  .child(
                    neoButton("dlg-rb-up", "..", t, {
                      h: 22,
                      px: 7,
                      size: 9.5,
                      tooltip: `Naik ke ${parentPath}`,
                      onClick: (_e, cx) => openRemoteBrowser(cx, parentPath),
                    })
                  )
                  .child(
                    neoButton("dlg-rb-www", "/var/www", t, {
                      h: 22,
                      px: 6,
                      size: 8.5,
                      onClick: (_e, cx) => openRemoteBrowser(cx, "/var/www"),
                    })
                  )
                  .child(
                    neoButton("dlg-rb-home", "~", t, {
                      h: 22,
                      px: 6,
                      size: 8.5,
                      onClick: (_e, cx) => openRemoteBrowser(cx, ""),
                    })
                  )
                  .child(div().text_size(9.5).font_semibold().text_color(t.working).truncate().flex_1().child(browsePath || "..."))
              )
              .child(
                neoButton("dlg-rb-select", "PILIH", t, {
                  solid: true,
                  bg: t.done,
                  fg: "#0b0c12",
                  h: 22,
                  px: 9,
                  size: 8.5,
                  onClick: () => {
                    if (!browsePath) return;
                    applySelectedDir(browsePath);
                  },
                })
              )
          )
          .when(Boolean(view.remoteBrowseLoading), (r) =>
            r.child(div().text_size(10.5).text_color(t.muted).p(6).child(`Membaca direktori di ${machLabel}...`))
          )
          .when(Boolean(view.remoteBrowseError), (r) =>
            r.child(div().text_size(10).text_color(t.unknown).p(6).child(`Gagal membaca remote: ${view.remoteBrowseError}`))
          )
          .when(!view.remoteBrowseLoading && !view.remoteBrowseError, (r) =>
            r.child(
              v_flex()
                .id("dlg-rb-list")
                .flex_1()
                .min_h(0)
                .gap(4)
                .overflow_y_scrollbar()
                .when(browseDirs.length === 0, (e2) =>
                  e2.child(div().text_size(10.5).text_color(t.dim).p(6).child("Tidak ada sub-folder di sini."))
                )
                .children(
                  browseDirs.map((dname) => {
                    const nextPath = browsePath === "/" ? `/${dname}` : `${browsePath.replace(/\/+$/, "")}/${dname}`;
                    return h_flex()
                      .id(`dlg-rb-item-${dname}`)
                      .px(9)
                      .py(6)
                      .rounded(7)
                      .bg(t.surface)
                      .border_1()
                      .border_color(t.border)
                      .items_center()
                      .justify_between()
                      .gap(6)
                      .cursor_pointer()
                      .hover((s) => s.bg(t.hover).border_color(t.working))
                      .on_click((_e, cx) => openRemoteBrowser(cx, nextPath))
                      .child(
                        h_flex()
                          .items_center()
                          .gap(6)
                          .min_w_0()
                          .child(icon("folder", 12, t.blocked))
                          .child(div().text_size(11).font_semibold().text_color(t.foreground).truncate().child(dname))
                      )
                      .child(div().text_size(9).text_color(t.dim).child("OPEN ->"));
                  })
                )
            )
          )
      )
    )
    .when(Boolean(curCustom), (el) =>
      el.child(
        h_flex()
          .px(9)
          .py(6)
          .rounded(8)
          .bg("#2a240e")
          .border_1()
          .border_color(t.blocked)
          .items_center()
          .justify_between()
          .gap(8)
          .child(div().text_size(10).text_color(t.blocked).truncate().flex_1().child(`Override: ${curCustom}`))
          .child(
            h_flex()
              .gap(4)
              .flex_none()
              .child(
                neoButton("dlg-dir-open-space", "OPEN SPACE", t, {
                  solid: true,
                  bg: t.blocked,
                  fg: "#0b0c12",
                  h: 20,
                  px: 7,
                  size: 8.5,
                  onClick: () => applySelectedDir(curCustom),
                })
              )
              .child(
                neoButton("dlg-dir-reset", "Follow Pane", t, {
                  h: 20,
                  px: 7,
                  size: 8.5,
                  onClick: () => {
                    setShared(CUSTOM_DIR_KEY, "");
                    bumpRev();
                    close();
                  },
                })
              )
          )
      )
    )
    .when(!browseOpen, (el) =>
      el
        .child(div().text_size(10).font_bold().text_color(t.muted).child("EXISTING SPACES"))
        .child(
          v_flex()
            .id("dlg-dir-spaces")
            .flex_1()
            .min_h(0)
            .gap(6)
            .overflow_y_scrollbar()
            .children(
              spList.map((sp) =>
                h_flex()
                  .id(`dlg-sp-${sp.id}`)
                  .px(10)
                  .py(7)
                  .rounded(9)
                  .bg(sp.active && !curCustom ? (t.selected ?? "#272347") : t.canvas)
                  .border_1()
                  .border_color(sp.active && !curCustom ? t.accent : t.border)
                  .items_center()
                  .justify_between()
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover))
                  .on_click(() => {
                    setShared(CUSTOM_DIR_KEY, "");
                    run("space.select", { id: sp.id });
                    bumpRev();
                    close();
                  })
                  .child(
                    v_flex()
                      .min_w_0()
                      .child(div().text_size(11.5).font_bold().text_color(t.foreground).truncate().child(sp.name))
                      .child(div().text_size(9.5).text_color(t.dim).truncate().child(sp.folder || (sp.machine ? `remote: ${machineAlias(sp.machine)}` : "~")))
                  )
                  .child(neoBadge(sp.machine ? machineAlias(sp.machine) : "LOCAL", sp.machine ? t.working : t.done, "#0b0c12", { h: 16, px: 5, size: 8 }))
              )
            )
        )
    )
    .child(h_flex().justify_end().child(neoButton("dlg-dclose", "CLOSE", t, { h: 28, onClick: close })));
}

function renderPickModel(view, t, close) {
  const scopes = [
    { id: "default", label: "DEFAULT", col: t.accent },
    { id: "discuss", label: "DISCUSS", col: "#a78bfa" },
    { id: "A", label: "TRACK A", col: "#22d3ee" },
    { id: "B", label: "TRACK B", col: "#facc15" },
    { id: "C", label: "TRACK C", col: "#fb7185" },
    { id: "deploy", label: "DEPLOY", col: "#a3e635" },
  ];
  const cfg = getModelConfig();
  const models = getAvailableModels();
  const curScope = view.dlgModelScope || props()?.scope || "default";
  const curSelected = cfg[curScope] || cfg.default;

  return v_flex()
    .size_full()
    .min_h(0)
    .bg(t.surface)
    .p(16)
    .gap(11)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .items_center()
            .gap(7)
            .child(icon("cpu", 15, t.accent))
            .child(div().text_size(14).font_bold().text_color(t.foreground).child("SELECT MODEL"))
        )
        .child(
          neoButton("dlg-refresh-models", "REFRESH", t, {
            icon: "refresh",
            h: 24,
            px: 8,
            size: 9.5,
            onClick: (_e, cx) => {
              cx.spawn(async (cx) => {
                await refreshModels(getActiveMachine());
                cx.notify();
              });
            },
          })
        )
    )
    // Scope pills
    .child(
      h_flex()
        .gap(4)
        .children(
          scopes.map((sc) => {
            const active = curScope === sc.id;
            return div()
              .id(`mscope-${sc.id}`)
              .flex_1()
              .h(26)
              .rounded(7)
              .flex()
              .items_center()
              .justify_center()
              .bg(active ? sc.col : t.raised)
              .border_2()
              .border_color(active ? "#05060a" : t.border)
              .text_size(8.5)
              .font_bold()
              .text_color(active ? "#0b0c12" : t.muted)
              .cursor_pointer()
              .on_click((_e, cx) => {
                view.dlgModelScope = sc.id;
                cx.notify();
              })
              .child(sc.label);
          })
        )
    )
    .child(
      div()
        .text_size(10)
        .text_color(t.muted)
        .child(`Active for ${curScope.toUpperCase()}: ${shortModelLabel(curSelected)} (${curSelected})`)
    )
    // Models list
    .child(
      v_flex()
        .id("dlg-models-scroll")
        .flex_1()
        .min_h(0)
        .gap(6)
        .overflow_y_scrollbar()
        .children(
          models.map((m) => {
            const selected = m.id === curSelected;
            const isHelium = /helium/i.test(m.id);
            const effort = (m.id.match(/(xhigh|high|medium|low)$/i)?.[1] ?? "").toUpperCase();
            return h_flex()
              .id(`mopt-${m.id}`)
              .px(10)
              .py(8)
              .rounded(10)
              .bg(selected ? "#1c2b0d" : t.canvas)
              .border_t_2()
              .border_l_2()
              .border_r(3)
              .border_b(4)
              .border_color(selected ? t.done : t.border)
              .items_center()
              .justify_between()
              .gap(8)
              .cursor_pointer()
              .hover((s) => s.bg(selected ? "#233611" : t.hover))
              .on_click(() => {
                setModelForScope(curScope, m.id);
                notify({ title: `Model updated (${curScope})`, body: m.label, level: "success", timeout: 2000 });
                close();
              })
              .child(
                v_flex()
                  .min_w_0()
                  .child(div().text_size(12).font_bold().text_color(t.foreground).child(m.label))
                  .child(div().text_size(9.5).text_color(t.dim).child(m.id))
              )
              .child(
                h_flex()
                  .gap(4)
                  .child(neoBadge(isHelium ? "HELIUM" : "HYDROGEN", isHelium ? t.accent : t.working, "#0b0c12", { h: 17, px: 5, size: 8 }))
                  .when(Boolean(effort), (el) => el.child(neoBadge(effort, selected ? t.done : t.raised, selected ? "#0b0c12" : t.muted, { h: 17, px: 5, size: 8 })))
              );
          })
        )
    )
    .child(h_flex().justify_end().child(neoButton("dlg-mod-close", "CLOSE", t, { h: 28, onClick: close })));
}

function renderAccountDialog(t, close) {
  const activeMachine = getActiveMachine();
  const isRemote = Boolean(activeMachine);
  const q = getQuota(activeMachine);
  const weekly = q.buckets?.find((b) => b.window === "weekly");
  const fiveH = q.buckets?.find((b) => b.window === "5h");

  return v_flex()
    .size_full()
    .min_h(0)
    .bg(t.surface)
    .p(16)
    .gap(11)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .items_center()
            .gap(7)
            .child(icon("gauge", 16, t.accent))
            .child(div().text_size(14).font_bold().text_color(t.foreground).child("AKUN ANTIGRAVITY"))
        )
        .child(neoBadge(isRemote ? machineAlias(activeMachine) : "LOCAL", isRemote ? t.working : t.done, "#0b0c12", { h: 19, px: 7, size: 9 }))
    )
    // Current account card
    .child(
      v_flex()
        .p(11)
        .gap(6)
        .rounded(11)
        .bg(t.canvas)
        .border_t_2()
        .border_l_2()
        .border_r(3)
        .border_b(4)
        .border_color(t.border)
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .child(div().text_size(10).font_bold().text_color(t.dim).child("AKUN AKTIF"))
            .child(
              h_flex()
                .gap(5)
                .child(neoBadge(`WK ${weekly?.pct != null ? `${Math.round(weekly.pct)}%` : "--"}`, t.done, "#0b0c12", { h: 16, px: 5, size: 8.5 }))
                .child(neoBadge(`5H ${fiveH?.pct != null ? `${Math.round(fiveH.pct)}%` : "--"}`, t.working, "#0b0c12", { h: 16, px: 5, size: 8.5 }))
            )
        )
        .child(div().text_size(13.5).font_bold().text_color(t.accent).child(q.accountEmail || "Belum terdeteksi / belum login"))
        .child(
          div()
            .text_size(9.5)
            .text_color(t.muted)
            .child("Saat ganti akun berhasil, semua tab worker agy di mesin ini otomatis ditutup & dibuka ulang memakai akun baru.")
        )
    )
    // Actions
    .child(
      v_flex()
        .gap(8)
        .child(
          neoButton("acc-switch", "GANTI AKUN (LOGOUT → LOGIN → RESTART)", t, {
            solid: true,
            bg: t.solid,
            fg: t.solid_foreground,
            icon: "refresh",
            h: 36,
            size: 10.5,
            onClick: () => {
              queueAccountCmd({ action: "switch", machine: activeMachine, noBrowser: isRemote, logoutFirst: true, restartAfter: true });
              close();
            },
          }).w_full()
        )
        .child(
          h_flex()
            .gap(7)
            .child(
              neoButton("acc-login-browser", "LOGIN (BROWSER)", t, {
                solid: true,
                bg: t.accent,
                fg: "#0b0c12",
                h: 32,
                size: 10,
                onClick: () => {
                  queueAccountCmd({ action: "login", machine: activeMachine, noBrowser: false, logoutFirst: false, restartAfter: true });
                  close();
                },
              }).flex_1()
            )
            .child(
              neoButton("acc-login-code", "LOGIN (URL / KODE)", t, {
                solid: true,
                bg: t.working,
                fg: "#0b0c12",
                h: 32,
                size: 10,
                onClick: () => {
                  queueAccountCmd({ action: "login", machine: activeMachine, noBrowser: true, logoutFirst: false, restartAfter: true });
                  close();
                },
              }).flex_1()
            )
        )
        .child(
          h_flex()
            .gap(7)
            .child(
              neoButton("acc-logout", "LOGOUT", t, {
                solid: true,
                bg: t.unknown,
                fg: "#0b0c12",
                h: 30,
                size: 10,
                onClick: () => {
                  queueAccountCmd({ action: "logout", machine: activeMachine });
                  close();
                },
              }).flex_1()
            )
            .child(
              neoButton("acc-restart-tabs", "RESTART SEMUA TAB AGY", t, {
                h: 30,
                size: 9.5,
                onClick: () => {
                  queueAccountCmd({ action: "restart", machine: activeMachine });
                  close();
                },
              }).flex_1()
            )
        )
    )
    .child(
      h_flex()
        .justify_between()
        .items_center()
        .pt(2)
        .child(
          neoButton("acc-refresh-q", "REFRESH KUOTA", t, {
            icon: "refresh",
            h: 28,
            size: 9.5,
            onClick: (_e, cx) => {
              cx.spawn(async (cx) => {
                await refreshQuota({ force: true, machine: activeMachine });
                cx.notify();
              });
            },
          })
        )
        .child(neoButton("acc-close", "TUTUP", t, { h: 28, onClick: close }))
    );
}

function renderDeployCfgDialog(view, t, close) {
  const p = props();
  const det = p?.detected ?? view.snapshot?.deployEnvs ?? { hasDev: false, devHint: "", hasProd: false, prodHint: "" };
  const targetSnap = p?.info ? { info: p.info, deployEnvs: det } : view.snapshot;
  const projectLabel = targetSnap?.info?.projectName || "project";
  const topologies = [
    { id: "auto", label: "AUTO", col: t.accent },
    { id: "dev_only", label: "DEV ONLY", col: t.working },
    { id: "prod_only", label: "PROD ONLY", col: t.unknown },
    { id: "both", label: "DEV + PROD", col: t.done },
  ];
  const detSummary = [
    det.hasDev ? `DEV (${det.devHint || "found"})` : null,
    det.hasProd ? `PROD (${det.prodHint || "found"})` : null,
  ].filter(Boolean).join(" + ") || "Belum ada script/skill deploy terdeteksi";

  return v_flex()
    .size_full()
    .min_h(0)
    .bg(t.surface)
    .p(16)
    .gap(11)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .child(
          h_flex()
            .items_center()
            .gap(7)
            .child(icon("rocket", 15, t.done))
            .child(div().text_size(14).font_bold().text_color(t.foreground).child("DEPLOY ENVIRONMENT"))
        )
        .child(neoBadge(projectLabel, t.accent, "#0b0c12", { h: 19, px: 7, size: 9 }))
    )
    .child(
      v_flex()
        .p(9)
        .gap(3)
        .rounded(9)
        .bg(t.canvas)
        .border_1()
        .border_color(t.border)
        .child(div().text_size(9).font_bold().text_color(t.dim).child("AUTO-DETECT PROJECT"))
        .child(div().text_size(10.5).text_color(t.foreground).truncate().child(detSummary))
    )
    .child(
      v_flex()
        .gap(5)
        .child(div().text_size(10).font_bold().text_color(t.muted).child("TOPOLOGI SERVER / VPS"))
        .child(
          h_flex()
            .gap(5)
            .children(
              topologies.map((tp) => {
                const active = view.dlgDeployTopology === tp.id;
                return div()
                  .id(`dlg-dtop-${tp.id}`)
                  .flex_1()
                  .h(28)
                  .rounded(8)
                  .flex()
                  .items_center()
                  .justify_center()
                  .bg(active ? tp.col : t.raised)
                  .border_2()
                  .border_color(active ? "#05060a" : t.border)
                  .text_size(9)
                  .font_bold()
                  .text_color(active ? "#0b0c12" : t.muted)
                  .cursor_pointer()
                  .on_click((_e, cx) => {
                    view.dlgDeployTopology = tp.id;
                    cx.notify();
                  })
                  .child(tp.label);
              })
            )
        )
    )
    .child(
      v_flex()
        .gap(4)
        .child(div().text_size(10).font_bold().text_color(t.working).child("DEV DEPLOY COMMAND"))
        .child(div().rounded(9).bg(t.canvas).border_2().border_color(t.input).px(9).py(6).text_size(11.5).text_color(t.foreground).child(Input.new(view.dlgDevCmd)))
    )
    .child(
      v_flex()
        .gap(4)
        .child(div().text_size(10).font_bold().text_color(t.unknown).child("PROD DEPLOY COMMAND"))
        .child(div().rounded(9).bg(t.canvas).border_2().border_color(t.input).px(9).py(6).text_size(11.5).text_color(t.foreground).child(Input.new(view.dlgProdCmd)))
    )
    .child(
      div()
        .text_size(9.5)
        .text_color(t.dim)
        .child("Tip: DEV + NO BUMP aman tanpa mengubah tag PROD. DEV + MINOR/MAJOR memakai suffix `-dev` agar tidak bentrok dengan versi PROD.")
    )
    .child(
      h_flex()
        .justify_end()
        .gap(8)
        .pt(2)
        .child(neoButton("dlg-dcfg-cancel", "BATAL", t, { h: 30, onClick: close }))
        .child(
          neoButton("dlg-dcfg-save", "SIMPAN", t, {
            solid: true,
            bg: t.solid,
            fg: t.solid_foreground,
            h: 30,
            px: 14,
            onClick: () => {
              const topology = view.dlgDeployTopology || "auto";
              const devCmd = view.dlgDevCmd.value().trim();
              const prodCmd = view.dlgProdCmd.value().trim();
              updateDeployCfg(targetSnap, { topology, devCmd, prodCmd });
              notify({ title: "Deploy config disimpan", body: `${projectLabel} · ${topology.toUpperCase()}`, level: "success", timeout: 2200 });
              close();
            },
          })
        )
    );
}

function renderConfirmDeployDialog(view, t, close) {
  const p = props() ?? {};
  const mode = p.mode || "prepare";
  const targetEnv = p.targetEnv || "none";
  const deployCmd = p.deployCmd || null;
  const projectLabel = p.projectName || "workspace";
  const machineLabel = p.machine ? machineAlias(p.machine) : "LOCAL";
  const curVersion = p.currentVersion || "v0.1.0";
  const pendingCount = Number(p.pendingCount ?? 0);
  const staleWorkerCount = Number(p.staleWorkerCount ?? 0);
  const staleWorkerIds = Array.isArray(p.staleWorkerIds) ? p.staleWorkerIds : [];
  const totalTasks = Number(p.totalTasks ?? 0);
  const pendingIds = Array.isArray(p.pendingIds) ? p.pendingIds : [];
  const unreleasedClaimsCount = Number(p.unreleasedClaimsCount ?? 0);
  const scanOffline = Boolean(p.scanOffline);
  const step = Number(view.dlgDeployConfirmStep ?? 1);

  const releaseCmd = mode === "major" ? "/release-publish-mayor" : mode === "minor" ? "/release-publish" : "/release";
  const modeLabel = mode === "major" ? "MAJOR BUMP" : mode === "minor" ? "MINOR BUMP" : "PREPARE / NO BUMP";
  const envLabel = targetEnv === "dev" ? "DEV" : targetEnv === "prod" ? "PROD" : "NO DEPLOY";
  const envCol = targetEnv === "prod" ? t.unknown : targetEnv === "dev" ? t.working : t.muted;
  const versionEffect =
    targetEnv === "dev" && mode === "prepare"
      ? "Tidak menaikkan tag versi resmi PROD"
      : targetEnv === "dev"
        ? "Memakai suffix prerelease -dev (mis. vX.Y-dev)"
        : mode === "prepare"
          ? "Menyusun CHANGELOG tanpa membuat tag versi baru"
          : mode === "major"
            ? "Menaikkan versi MAJOR resmi + tag & push Git"
            : "Menaikkan versi MINOR resmi + tag & push Git";
  const hasRisk = scanOffline || pendingCount > 0 || unreleasedClaimsCount > 0 || targetEnv === "prod" || mode === "major";
  const accentCol = step === 2 ? t.unknown : hasRisk ? t.blocked : t.done;

  return v_flex()
    .size_full()
    .bg(t.surface)
    .p(16)
    .gap(11)
    .child(
      h_flex()
        .items_center()
        .justify_between()
        .gap(8)
        .child(
          h_flex()
            .items_center()
            .gap(7)
            .child(icon("rocket", 16, accentCol))
            .child(
              div()
                .text_size(13.5)
                .font_bold()
                .text_color(t.foreground)
                .child(step === 2 ? "KONFIRMASI AKHIR DEPLOYER" : "KONFIRMASI DEPLOYER")
            )
        )
        .child(neoBadge(`${step}/2`, accentCol, "#0b0c12", { h: 19, px: 7, size: 9 }))
    )
    // Action Summary Card
    .child(
      v_flex()
        .p(10)
        .gap(6)
        .rounded(10)
        .bg(t.canvas)
        .border_2()
        .border_color(accentCol)
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(6)
            .child(div().text_size(10.5).text_color(t.dim).child("TARGET"))
            .child(
              h_flex()
                .items_center()
                .gap(5)
                .child(neoBadge(machineLabel, t.raised, t.foreground, { border: t.border, h: 17, px: 5, size: 8.5 }))
                .child(div().text_size(11).font_bold().text_color(t.foreground).child(projectLabel))
            )
        )
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(6)
            .child(div().text_size(10.5).text_color(t.dim).child("ENVIRONMENT"))
            .child(
              h_flex()
                .items_center()
                .gap(5)
                .child(neoBadge(envLabel, envCol, "#0b0c12", { h: 17, px: 6, size: 8.5 }))
                .when(Boolean(deployCmd), (el) => el.child(div().text_size(10).text_color(t.muted).child(deployCmd)))
            )
        )
        .child(
          h_flex()
            .items_center()
            .justify_between()
            .gap(6)
            .child(div().text_size(10.5).text_color(t.dim).child("AKSI / VERSI"))
            .child(
              h_flex()
                .items_center()
                .gap(5)
                .child(neoBadge(modeLabel, mode === "major" ? t.unknown : t.accent, "#0b0c12", { h: 17, px: 6, size: 8.5 }))
                .child(div().text_size(10.5).font_bold().text_color(t.foreground).child(curVersion))
            )
        )
        .child(div().text_size(9.5).text_color(t.muted).child(`${releaseCmd} · ${versionEffect}`))
    )
    // Safety / Readiness Checks
    .child(
      v_flex()
        .p(9)
        .gap(5)
        .rounded(9)
        .bg(scanOffline || pendingCount > 0 || unreleasedClaimsCount > 0 ? "#2e161d" : "#16240c")
        .border_1()
        .border_color(scanOffline || pendingCount > 0 || unreleasedClaimsCount > 0 ? t.unknown : t.done)
        .when(scanOffline, (el) =>
          el.child(div().text_size(10).font_bold().text_color(t.unknown).child("• Koneksi offline — status task belum tersinkron terbaru!"))
        )
        .when(pendingCount > 0, (el) =>
          el.child(
            div()
              .text_size(10)
              .font_bold()
              .text_color(t.blocked)
              .child(`• Masih ada ${pendingCount} task belum selesai${pendingIds.length > 0 ? ` (${pendingIds.join(", ")}${pendingCount > pendingIds.length ? ", ..." : ""})` : ""}`)
          )
        )
        .when(staleWorkerCount > 0, (el) =>
          el.child(
            div()
              .text_size(9.5)
              .font_semibold()
              .text_color(t.muted)
              .child(`• ${staleWorkerCount} slot worker.json sisa (${staleWorkerIds.join(", ")}) akan otomatis direset ke IDLE setelah release.`)
          )
        )
        .when(unreleasedClaimsCount > 0, (el) =>
          el.child(
            div()
              .text_size(10)
              .font_bold()
              .text_color(t.blocked)
              .child(`• Masih ada ${unreleasedClaimsCount} claim aktif di .imdo/claims.json belum dilepas`)
          )
        )
        .when(!scanOffline && pendingCount === 0 && unreleasedClaimsCount === 0, (el) =>
          el.child(
            div()
              .text_size(10)
              .font_bold()
              .text_color(t.done)
              .child(totalTasks > 0 ? `• Pre-check lokal aman (${totalTasks}/${totalTasks} task selesai, 0 claim aktif).` : "• Tidak ada task aktif atau claim menggantung terdeteksi.")
          )
        )
    )
    // Step 2 explicit double-confirm prompt + optional auto-clear notes toggle
    .child(
      v_flex()
        .flex_1()
        .gap(7)
        .child(
          h_flex()
            .id("dlg-dep-clear-notes")
            .px(9)
            .py(6)
            .rounded(8)
            .bg(view.dlgDeployClearNotes !== false ? "#1c2b0d" : t.canvas)
            .border_1()
            .border_color(view.dlgDeployClearNotes !== false ? t.done : t.border)
            .items_center()
            .gap(7)
            .cursor_pointer()
            .on_click((_e, cx) => {
              view.dlgDeployClearNotes = view.dlgDeployClearNotes === false;
              cx.notify();
            })
            .child(
              h_flex()
                .size(16)
                .flex_none()
                .rounded(4)
                .bg(view.dlgDeployClearNotes !== false ? t.done : t.raised)
                .border_1()
                .border_color("#05060a")
                .items_center()
                .justify_center()
                .text_size(10)
                .font_bold()
                .text_color("#0b0c12")
                .child(view.dlgDeployClearNotes !== false ? "✓" : "")
            )
            .child(
              div()
                .text_size(9.5)
                .font_semibold()
                .text_color(t.foreground)
                .child("Bersihkan notes & diskusi yang sudah dirilis (planned/done) setelah release")
            )
        )
        .child(
          div()
            .p(9)
            .rounded(9)
            .bg(step === 2 ? "#33141c" : t.raised)
            .border_1()
            .border_color(step === 2 ? t.unknown : t.border)
            .text_size(10.5)
            .font_semibold()
            .text_color(step === 2 ? t.unknown : t.muted)
            .child(
              step === 2
                ? `Konfirmasi ke-2 (FINAL): Yakin benar-benar mau menjalankan ${releaseCmd} ke ${envLabel} pada ${projectLabel}?`
                : `Langkah 1 dari 2: Periksa target environment, mode rilis, dan status task di atas sebelum lanjut ke konfirmasi akhir.`
            )
        )
    )
    // Buttons
    .child(
      h_flex()
        .flex_none()
        .justify_between()
        .items_center()
        .gap(8)
        .child(
          h_flex()
            .gap(6)
            .child(neoButton("dlg-dep-cancel", "BATAL", t, { h: 32, px: 12, onClick: close }))
            .when(step === 2, (el) =>
              el.child(
                neoButton("dlg-dep-back", "KEMBALI", t, {
                  h: 32,
                  px: 10,
                  onClick: (_e, cx) => {
                    view.dlgDeployConfirmStep = 1;
                    cx.notify();
                  },
                })
              )
            )
        )
        .child(
          step === 1
            ? neoButton("dlg-dep-step1", "LANJUT (1/2) ->", t, {
                solid: true,
                bg: t.blocked,
                fg: "#0b0c12",
                h: 32,
                px: 14,
                onClick: (_e, cx) => {
                  view.dlgDeployConfirmStep = 2;
                  cx.notify();
                },
              })
            : neoButton("dlg-dep-step2", "YA, JALANKAN (2/2)", t, {
                solid: true,
                bg: targetEnv === "prod" || mode === "major" ? t.unknown : t.done,
                fg: "#0b0c12",
                icon: "rocket",
                h: 32,
                px: 14,
                onClick: () => {
                  queueDeployCmd({ mode, env: targetEnv, machine: p.machine ?? null, clearNotes: view.dlgDeployClearNotes !== false });
                  close();
                },
              })
        )
    );
}

export function renderDialog(view, t) {
  const p = props();
  const kind = p?.kind ?? "add_note";
  const close = () => {
    // Always flush any unsaved note edits before closing (protects against Esc / X / Cancel data loss!).
    if (view.flushNoteDraft && (kind === "add_note" || kind === "edit_note")) {
      view.flushNoteDraft();
    }
    if (p?.overlay) closeOverlay(p.overlay);
  };

  if (kind === "account") return renderAccountDialog(t, close);
  if (kind === "confirm_deploy") return renderConfirmDeployDialog(view, t, close);
  if (kind === "deploy_cfg") return renderDeployCfgDialog(view, t, close);
  if (kind === "switch_machine") return renderSwitchMachine(t, close);
  if (kind === "switch_dir") return renderSwitchDir(view, t, close);
  if (kind === "pick_model") return renderPickModel(view, t, close);

  if (kind === "add_worker" || kind === "edit_worker") {
    const isEdit = kind === "edit_worker";
    const targetWorker = p?.worker ?? null;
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
          .child(div().text_size(14).font_bold().text_color(t.foreground).child(isEdit ? `EDIT WORKER · ${targetWorker?.name ?? ""}` : "ADD WORKER AGENT"))
          .child(neoBadge(isEdit ? "EDIT" : "NEW", isEdit ? t.blocked : t.accent, "#0b0c12"))
      )
      .child(
        v_flex()
          .gap(4)
          .child(div().text_size(10).font_bold().text_color(t.muted).child("NAMA WORKER"))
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
          .child(div().text_size(10).font_bold().text_color(t.muted).child("TRACK / DIVISI"))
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
          .justify_between()
          .items_center()
          .gap(8)
          .pt(4)
          .child(
            isEdit && targetWorker
              ? neoButton("dlg-del-worker", "HAPUS", t, {
                  solid: true,
                  bg: t.unknown,
                  fg: "#0b0c12",
                  h: 30,
                  px: 10,
                  onClick: (_e, cx) => {
                    cx.spawn(async () => {
                      await removeWorker(targetWorker.id, view.snapshot);
                      close();
                    });
                  },
                })
              : div()
          )
          .child(
            h_flex()
              .gap(8)
              .child(neoButton("dlg-cancel", "BATAL", t, { h: 30, onClick: close }))
              .child(
                neoButton("dlg-submit-worker", isEdit ? "SIMPAN" : "ADD WORKER", t, {
                  solid: true,
                  bg: t.solid,
                  fg: t.solid_foreground,
                  h: 30,
                  onClick: (_e, cx) => {
                    const name = view.dlgName.value().trim();
                    if (!name) return;
                    const label = view.dlgRole.value().trim();
                    cx.spawn(async () => {
                      if (isEdit && targetWorker) {
                        await updateWorker(targetWorker.id, { name, label, track: view.dlgTrack }, view.snapshot);
                      } else {
                        await addWorker({ name, label, track: view.dlgTrack }, view.snapshot);
                      }
                      close();
                    });
                  },
                })
              )
          )
      );
  }

  const isEditNote = kind === "edit_note";
  const targetNote = isEditNote ? (p?.note ?? null) : null;
  let saving = false;
  const attachments = Array.isArray(view.noteAttachments) ? view.noteAttachments : [];
  const isRemote = Boolean(view.snapshot?.info?.remote);
  const submitNote = (cx) => {
    if (saving) return;
    const title = view.noteTitleInput.value();
    const body = view.noteBodyInput.value().replace(/\n+$/, "");
    if (!title.trim() && !body.trim() && attachments.length === 0) return;
    saving = true;
    cx.spawn(async () => {
      if (isEditNote && targetNote) {
        await updateNote(targetNote.id, { title, body, priority: view.notePriority, attachments }, view.snapshot);
        clearEditNoteDraft(targetNote.id);
      } else {
        await addRawNote({ title, body, priority: view.notePriority, attachments }, view.snapshot);
        clearNoteDraft();
      }
      view.flushNoteDraft = null; // Don't re-save draft after successful submit!
      if (p?.overlay) closeOverlay(p.overlay);
    });
  };
  const draftExists = !isEditNote && hasNoteDraft();
  const handlePickImages = (cx) => {
    if (view.noteUploading) return;
    view.noteUploading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const added = await pickImagesForNote(view.snapshot);
        if (added.length > 0) {
          view.noteAttachments = [...(view.noteAttachments ?? []), ...added];
          if (!isEditNote) saveNoteDraft({ attachments: view.noteAttachments });
        }
      } finally {
        view.noteUploading = false;
        cx.notify();
      }
    });
  };
  const handlePasteClipboard = (cx, { silentIfNoImage = false } = {}) => {
    const now = Date.now();
    if (view.noteUploading || now - (view.lastPasteTriggerAt ?? 0) < 400) return;
    view.lastPasteTriggerAt = now;
    // Only flip noteUploading/notify upfront for explicit button clicks; silent Ctrl+V avoids flashing/re-rendering during text paste!
    if (!silentIfNoImage) {
      view.noteUploading = true;
      cx.notify();
    }
    cx.spawn(async (cx) => {
      try {
        const res = await pasteImageFromClipboard(view.snapshot, { silentIfNoImage });
        if (res?.ok && res.attachment) {
          view.noteAttachments = [...(view.noteAttachments ?? []), res.attachment];
          if (!isEditNote) saveNoteDraft({ attachments: view.noteAttachments });
          cx.notify();
        }
      } finally {
        if (!silentIfNoImage) {
          view.noteUploading = false;
          cx.notify();
        }
      }
    });
  };

  return v_flex()
    .id("dlg-note-root")
    .size_full()
    .min_h(0)
    .bg(t.surface)
    .p(20)
    .gap(12)
    .on_key_down((e, cx) => {
      const k = String(e.key ?? "").toLowerCase();
      if (k === "escape") {
        view.flushNoteDraft?.();
        return;
      }
      // Shift+Enter ALWAYS keeps the modal open & adds a newline inside Textarea!
      if (k === "enter" && e.modifiers?.shift) return;
      // Ctrl+Enter / Cmd+Enter saves cleanly from anywhere inside the modal.
      if (k === "enter" && (e.modifiers?.control || e.modifiers?.platform)) {
        cx.stop_propagation();
        submitNote(cx);
        return;
      }
      // Ctrl+V / Cmd+V checks clipboard for an image silently (never blocks normal text paste!).
      if (k === "v" && (e.modifiers?.control || e.modifiers?.platform)) {
        handlePasteClipboard(cx, { silentIfNoImage: true });
      }
    })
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
            .child(icon("notes", 18, t.accent))
            .child(div().text_size(16).font_bold().text_color(t.foreground).child(isEditNote ? `EDIT NOTE · ${targetNote?.id ?? ""}` : "TAMBAH RAW NOTE"))
            .child(neoBadge(isEditNote ? "RAW" : "/notes", isEditNote ? t.blocked : t.accent, "#0b0c12", { h: 20, px: 7, size: 9.5 }))
            .when(draftExists, (el) => el.child(neoBadge("DRAFT TERSIMPAN", t.blocked, "#0b0c12", { h: 20, px: 7, size: 8.5 })))
        )
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(neoBadge("CTRL+ENTER: SIMPAN", t.done, "#0b0c12", { h: 20, px: 7, size: 8.5 }))
            .child(neoBadge("SHIFT+ENTER: BARIS BARU", t.raised, t.muted, { border: t.border, h: 20, px: 7, size: 8.5 }))
            .when(draftExists, (el) =>
              el.child(
                neoButton("dlg-clear-draft", "RESET DRAFT", t, {
                  h: 24,
                  px: 8,
                  size: 8.5,
                  onClick: (_e, cx) => {
                    clearNoteDraft();
                    view.noteTitleInput.set_value("");
                    view.noteBodyInput.set_value("");
                    view.notePriority = "med";
                    view.noteAttachments = [];
                    cx.notify();
                  },
                })
              )
            )
            .child(
              neoButton("dlg-x-n", "", t, {
                icon: "x",
                h: 28,
                px: 8,
                tooltip: "Tutup (draft tetap aman)",
                onClick: close,
              })
            )
        )
    )
    .child(
      v_flex()
        .flex_none()
        .gap(6)
        .child(div().text_size(11).font_bold().text_color(t.muted).child("JUDUL SINGKAT"))
        .child(
          div()
            .rounded(11)
            .bg(t.canvas)
            .border_t_2()
            .border_l_2()
            .border_r(3)
            .border_b(4)
            .border_color(t.input)
            .px(12)
            .py(9)
            .text_size(14)
            .text_color(t.foreground)
            .child(Input.new(view.noteTitleInput))
        )
    )
    .child(
      v_flex()
        .flex_1()
        .min_h(0)
        .gap(6)
        .child(div().text_size(11).font_bold().text_color(t.muted).child("CATATAN MENTAH / DETAIL PERBAIKAN"))
        .child(
          div()
            .flex_1()
            .min_h(160)
            .rounded(12)
            .bg(t.canvas)
            .border_t_2()
            .border_l_2()
            .border_r(3)
            .border_b(4)
            .border_color(t.accent)
            .p(12)
            .text_size(13.5)
            .text_color(t.foreground)
            .child(Textarea.new(view.noteBodyInput).size_full())
        )
    )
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
                .gap(6)
                .child(div().text_size(10.5).font_bold().text_color(t.muted).child(`LAMPIRAN GAMBAR (${attachments.length})`))
                .when(isRemote, (el) => el.child(neoBadge("AUTO UPLOAD VPS", t.working, "#0b0c12", { h: 16, px: 5, size: 7.5 })))
                .when(Boolean(view.noteUploading), (el) => el.child(neoBadge("UPLOADING...", t.blocked, "#0b0c12", { h: 16, px: 5, size: 7.5 })))
            )
            .child(
              h_flex()
                .gap(6)
                .child(
                  neoButton("dlg-paste-img", "CTRL+V IMG", t, {
                    h: 24,
                    px: 9,
                    size: 9,
                    tooltip: "Ambil screenshot/gambar dari clipboard lokal (otomatis upload ke VPS jika remote)",
                    onClick: (_e, cx) => handlePasteClipboard(cx, { silentIfNoImage: false }),
                  })
                )
                .child(
                  neoButton("dlg-pick-img", "+ PILIH GAMBAR", t, {
                    solid: true,
                    bg: t.accent,
                    fg: "#0b0c12",
                    h: 24,
                    px: 10,
                    size: 9,
                    tooltip: "Buka file browser lokal untuk memilih gambar (otomatis upload ke VPS jika remote)",
                    onClick: (_e, cx) => handlePickImages(cx),
                  })
                )
            )
        )
        .when(attachments.length > 0, (el) =>
          el.child(
            h_flex()
              .gap(6)
              .flex_wrap()
              .children(
                attachments.map((att, idx) =>
                  h_flex()
                    .px(8)
                    .h(26)
                    .gap(6)
                    .items_center()
                    .rounded(7)
                    .bg(t.canvas)
                    .border_1()
                    .border_color(att.remote ? t.done : t.border)
                    .child(
                      isRemote && !att.remote
                        ? neoButton(`dlg-att-up-${idx}`, "LOCAL ↑", t, {
                            solid: true,
                            bg: t.blocked,
                            fg: "#0b0c12",
                            h: 17,
                            px: 5,
                            size: 7.5,
                            tooltip: "Upload ulang gambar lokal ini ke VPS (.imdo/attachments/)",
                            onClick: (_e, cx) => {
                              if (view.noteUploading) return;
                              view.noteUploading = true;
                              cx.notify();
                              cx.spawn(async (cx) => {
                                try {
                                  const res = await retryUploadAttachment(att, view.snapshot);
                                  if (res?.ok && res.attachment) {
                                    view.noteAttachments = (view.noteAttachments ?? []).map((item, j) => (j === idx ? res.attachment : item));
                                    if (!isEditNote) saveNoteDraft({ attachments: view.noteAttachments });
                                  }
                                } finally {
                                  view.noteUploading = false;
                                  cx.notify();
                                }
                              });
                            },
                          })
                        : neoBadge(att.remote ? "VPS" : "LOCAL", att.remote ? t.done : t.raised, att.remote ? "#0b0c12" : t.muted, { h: 15, px: 4, size: 7.5 })
                    )
                    .child(
                      div()
                        .id(`dlg-att-open-${idx}`)
                        .text_size(9.5)
                        .font_semibold()
                        .text_color(t.foreground)
                        .max_w(180)
                        .truncate()
                        .cursor_pointer()
                        .on_click(() => openAttachmentLocal(att))
                        .child(`${att.name || "image"}${att.size ? ` (${Math.max(1, Math.round(att.size / 1024))}KB)` : ""}`)
                    )
                    .child(
                      div()
                        .id(`dlg-att-rm-${idx}`)
                        .cursor_pointer()
                        .tooltip("Hapus lampiran")
                        .on_click((_e, cx) => {
                          view.noteAttachments = (view.noteAttachments ?? []).filter((_, j) => j !== idx);
                          if (!isEditNote) saveNoteDraft({ attachments: view.noteAttachments });
                          cx.notify();
                        })
                        .child(icon("x", 10, t.dim))
                    )
                )
              )
          )
        )
    )
    .child(
      h_flex()
        .flex_none()
        .justify_between()
        .items_center()
        .pt(2)
        .child(
          h_flex()
            .gap(6)
            .items_center()
            .child(div().text_size(10.5).font_bold().text_color(t.dim).child("PRIORITAS:"))
            .children(
              ["low", "med", "high"].map((pr) => {
                const active = view.notePriority === pr;
                const col = pr === "high" ? t.unknown : pr === "med" ? t.blocked : t.done;
                return div()
                  .id(`dlg-pr-${pr}`)
                  .px(12)
                  .h(30)
                  .rounded(8)
                  .flex()
                  .items_center()
                  .bg(active ? col : t.raised)
                  .border_2()
                  .border_color(active ? "#05060a" : t.border)
                  .text_size(10.5)
                  .font_bold()
                  .text_color(active ? "#0b0c12" : t.muted)
                  .cursor_pointer()
                  .on_click((_e, cx) => {
                    view.notePriority = pr;
                    if (!isEditNote) saveNoteDraft({ priority: pr });
                    cx.notify();
                  })
                  .child(pr.toUpperCase());
              })
            )
        )
        .child(
          h_flex()
            .gap(10)
            .child(neoButton("dlg-cancel-n", isEditNote ? "BATAL" : "SIMPAN DRAFT & TUTUP", t, { h: 36, px: 14, size: 10.5, onClick: close }))
            .child(
              neoButton("dlg-save-n", isEditNote ? "SIMPAN PERUBAHAN" : "SIMPAN NOTE", t, {
                solid: true,
                bg: t.solid,
                fg: t.solid_foreground,
                icon: "check",
                h: 36,
                px: 18,
                size: 11.5,
                onClick: (_e, cx) => submitNote(cx),
              })
            )
        )
    );
}
