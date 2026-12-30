import { View } from "gpui-kit";
import { InputState, TextareaState } from "gpui-base";
import { props, theme, shared, setShared, window, checking, notify, closeOverlay } from "herdr";
import { getRetryQueue, getNoteDraft, saveNoteDraft, getEditNoteDraft, saveEditNoteDraft, pasteImageFromClipboard, clearAllWorkers, clearReleasedNotes, sendTaskToWorker, checkQuotaReady, ACCOUNT_CMD_KEY, DEPLOY_CMD_KEY, logoutAgy, startAgyLogin, restartAllAgyTerminals, triggerDeploy } from "./actions.js";
import { loadSnapshot, loadSshAliases, getSharedSnapshot, mergeLiveWorkers, defaultWorkers, defaultState, resolveProjectDir, REV_KEY, SNAP_SEQ_KEY } from "./state.js";
import { refreshQuota, refreshModels, getActiveMachine, activeMachineKey } from "./quota.js";
import { renderWorkersSidebar } from "./view_workers.js";
import { renderTabsBar } from "./view_tabs.js";
import { renderPaneHeader } from "./view_pane.js";
import { renderDashboard } from "./view_dashboard.js";
import { renderKanbanView } from "./view_kanban.js";
import { renderDiscussView } from "./view_discuss.js";
import { renderFlowView } from "./view_flow.js";
import { renderLogsView } from "./view_logs.js";
import { renderDialog } from "./view_dialogs.js";

export default class ImdoHarness extends View {
  init(_props, cx) {
    this.role = props()?.role ?? "dialog";
    this.isLeader = this.role === "tabs"; // Single polling leader (top bar is always visible) — avoids 7x exec storms!
    this.reloading = false;
    this.reloadQueued = false;
    this.lastRev = -1;
    this.lastSnapSeq = -1;
    this.lastDir = "";
    this.lastMachine = "";
    this.lastAccountCmdId = String(shared(ACCOUNT_CMD_KEY)?.id ?? "");
    this.lastDeployCmdId = String(shared(DEPLOY_CMD_KEY)?.id ?? "");
    this.dlgDeployConfirmStep = 1;
    this.dlgDeployClearNotes = true;
    this.noteAttachments = [];
    this.notePriority = "med";
    this.dlgTrack = "A";
    this.logKindFilter = "all";
    this.logWorkerFilter = "all";
    this.seenConflicts = new Set();
    const sharedSnap = getSharedSnapshot();
    this.snapshot = sharedSnap ?? {
      info: resolveProjectDir(),
      notes: [],
      discussions: [],
      workers: defaultWorkers(),
      claims: [],
      unreleasedClaims: [],
      conflicts: [],
      state: defaultState(),
      tasks: [],
      trackers: [],
      activeFolder: null,
      deployEnvs: { hasDev: false, devHint: "", hasProd: false, prodHint: "" },
      scanOffline: false,
      scanError: null,
      lastScanAt: null,
    };
    this.mergedWorkers = mergeLiveWorkers(this.snapshot.workers, this.snapshot.tasks ?? []);

    if (this.role === "dialog") {
      const kind = props()?.kind ?? "add_note";
      this.dialogKind = kind;
      const isEditNote = kind === "edit_note";
      const editNoteObj = isEditNote ? (props()?.note ?? null) : null;
      const editDraft = isEditNote ? getEditNoteDraft(editNoteObj?.id) : null;
      const draft = getNoteDraft();
      const targetW = props()?.worker ?? null;
      this.notePriority = isEditNote ? (editDraft?.priority || editNoteObj?.priority || "med") : (draft.priority || "med");
      this.noteAttachments = isEditNote
        ? (Array.isArray(editDraft?.attachments) ? [...editDraft.attachments] : (Array.isArray(editNoteObj?.attachments) ? [...editNoteObj.attachments] : []))
        : (Array.isArray(draft.attachments) ? [...draft.attachments] : []);
      this.noteTitleInput = InputState.new({
        placeholder: "Contoh: Animasi shuffle kartu lebih halus...",
        value: isEditNote ? (editDraft?.title ?? editNoteObj?.title ?? "") : (draft.title || ""),
      });
      this.noteBodyInput = TextareaState.new({
        placeholder: "Tulis catatan mentah atau ide perbaikan selengkapnya...\n(Shift+Enter untuk baris baru, Ctrl+Enter untuk simpan)",
        value: isEditNote ? (editDraft?.body ?? editNoteObj?.body ?? "") : (draft.body || ""),
        rows: 12,
      });
      this.noteDraftDirty = false;
      this.lastSavedDraftTitle = this.noteTitleInput.value();
      this.lastSavedDraftBody = this.noteBodyInput.value();
      this.dlgName = InputState.new({
        placeholder: "e.g. Kira",
        value: kind === "edit_worker" ? (targetW?.name ?? "") : "",
      });
      this.dlgRole = InputState.new({
        placeholder: "e.g. Frontend Architect",
        value: kind === "edit_worker" ? (targetW?.label ?? "") : "",
      });
      this.dlgTrack = kind === "edit_worker" ? (targetW?.track ?? "A") : "A";
      this.dlgDirInput = InputState.new({
        placeholder: resolveProjectDir().remote ? "/var/www/my-project" : "/home/gbeda/Development/my-project",
      });
      this.remoteBrowseOpen = false;
      this.remoteBrowsePath = "";
      this.remoteBrowseDirs = [];
      this.remoteBrowseLoading = false;
      this.remoteBrowseError = "";
      this.dlgModelScope = props()?.scope ?? "default";
      const depCfg = props()?.deployCfg ?? null;
      this.dlgDeployTopology = depCfg?.topology ?? "auto";
      this.dlgDevCmd = InputState.new({
        placeholder: "/deploy atau ./deploy-dev.sh",
        value: depCfg?.devCmd ?? "",
      });
      this.dlgProdCmd = InputState.new({
        placeholder: "/deploy-prod atau ./deploy-prod.sh",
        value: depCfg?.prodCmd ?? "",
      });

      if (kind === "add_note" || isEditNote) {
        // NEVER call setShared() on every single keystroke — it triggers a full cross-view re-render mid-edit!
        // Instead, mark dirty locally and flush quietly on a 1.5s interval, blur, and close.
        this.flushNoteDraft = () => {
          const title = this.noteTitleInput.value();
          const body = this.noteBodyInput.value();
          if (title === this.lastSavedDraftTitle && body === this.lastSavedDraftBody) return;
          this.lastSavedDraftTitle = title;
          this.lastSavedDraftBody = body;
          this.noteDraftDirty = false;
          if (isEditNote && editNoteObj?.id) {
            saveEditNoteDraft(editNoteObj.id, { title, body, priority: this.notePriority, attachments: this.noteAttachments });
          } else {
            saveNoteDraft({ title, body, priority: this.notePriority, attachments: this.noteAttachments });
          }
        };
        const markDirty = () => {
          this.noteDraftDirty = true;
        };
        this.noteTitleInput.on("change", markDirty);
        this.noteBodyInput.on("change", markDirty);
        this.noteTitleInput.on("blur", () => this.flushNoteDraft?.());
        this.noteBodyInput.on("blur", () => this.flushNoteDraft?.());
        this.noteTitleInput.on("submit", (_e, cx) => {
          this.noteBodyInput.focus();
          cx.notify();
        });
        // Handle native Ctrl+V / Cmd+V when clipboard holds an image directly inside focused Input or Textarea!
        const onPasteImage = (_e, cx) => {
          const now = Date.now();
          if (this.noteUploading || now - (this.lastPasteTriggerAt ?? 0) < 400) return;
          this.lastPasteTriggerAt = now;
          this.noteUploading = true;
          cx.notify();
          cx.spawn(async (cx) => {
            try {
              const res = await pasteImageFromClipboard(this.snapshot, { silentIfNoImage: true });
              if (res?.ok && res.attachment) {
                this.noteAttachments = [...(this.noteAttachments ?? []), res.attachment];
                if (isEditNote && editNoteObj?.id) saveEditNoteDraft(editNoteObj.id, { attachments: this.noteAttachments });
                else saveNoteDraft({ attachments: this.noteAttachments });
              }
            } finally {
              this.noteUploading = false;
              cx.notify();
            }
          });
        };
        this.noteTitleInput.on("paste_other", onPasteImage);
        this.noteBodyInput.on("paste_other", onPasteImage);
        // IMPORTANT: Do NOT bind noteBodyInput.on("submit") — GPUI Textarea fires it on Shift+Enter and closed the modal!
        if (!checking()) {
          cx.timer.every(1500, () => {
            if (this.noteDraftDirty) this.flushNoteDraft?.();
          });
        }
        if (isEditNote || (draft.title && !draft.body)) this.noteBodyInput.focus();
        else this.noteTitleInput.focus();
      }
    }

    if (checking()) return;

    // ONLY the single leader view polls remote/disk on init & timer — all sibling views consume shared snapshot!
    if (this.isLeader) {
      cx.spawn(async (cx) => {
        await loadSshAliases();
        cx.notify();
      });
    }
    if (this.isLeader || !sharedSnap) {
      this.reload(cx, { force: this.isLeader });
    }

    // Only the dashboard polls live Antigravity quota & models (shared with all views).
    if (this.role === "dashboard") {
      cx.spawn(async () => {
        await Promise.all([refreshQuota({ force: true }), refreshModels()]);
      });
      cx.timer.every(60000, () => {
        if (window()?.visible === false) return;
        const curM = getActiveMachine();
        refreshQuota({ force: false, machine: curM }).then((q) => {
          const rq = getRetryQueue().filter((x) => (x.machine ?? "local") === (curM ?? "local"));
          const ready = (q?.buckets ?? []).every((b) => typeof b.pct !== "number" || b.pct >= 5);
          if (rq.length > 0 && ready && !this.notifiedQuotaRefill) {
            this.notifiedQuotaRefill = true;
            notify({
              title: "Kuota Antigravity sudah terisi!",
              body: `${rq.length} task di Retry Queue siap dijalankan — klik RETRY NOW di Dashboard.`,
              level: "success",
              timeout: 7000,
            });
          } else if (!ready) {
            this.notifiedQuotaRefill = false;
          }
        });
      });
    }

    // Gentle single-leader sync every 10s (prevents 7-view herdr.exec storms!).
    if (this.isLeader) {
      cx.timer.every(10000, (cx) => {
        if (window()?.visible === false) return;
        this.reload(cx);
      });
    }
  }

  applySnapshot(snap) {
    if (!snap) return;
    this.snapshot = snap;
    this.lastDir = snap.info?.dir ?? "";
    this.mergedWorkers = mergeLiveWorkers(snap.workers ?? defaultWorkers(), snap.tasks ?? []);
  }

  async reloadAsync(opts = {}) {
    try {
      const snap = await loadSnapshot({ force: Boolean(opts.force), owner: this.role });
      if (snap) this.applySnapshot(snap);
    } catch {
      // keep previous snapshot
    }
  }

  reload(cx, opts = {}) {
    if (!cx || checking()) return;
    if (this.reloading) {
      if (opts.force) this.reloadQueued = true;
      return;
    }
    this.reloading = true;
    cx.spawn(async (cx) => {
      try {
        await this.reloadAsync(opts);
        cx.notify();
      } finally {
        this.reloading = false;
        if (this.reloadQueued) {
          this.reloadQueued = false;
          this.reload(cx, { force: true });
        }
      }
    });
  }

  processDashboardSnapshotEffects(cx) {
    const snap = this.snapshot;
    if (!snap || checking()) return;
    const prevRelKey = this.lastReleaseKey;
    const curRelCount = Array.isArray(snap.state?.releases) ? snap.state.releases.length : 0;
    const curVer = String(snap.state?.current_version ?? "");
    const curRelKey = `${snap.info?.machine ?? "local"}|${curVer}|${curRelCount}`;

    if (prevRelKey && prevRelKey.startsWith(`${snap.info?.machine ?? "local"}|`) && prevRelKey !== curRelKey) {
      this.lastReleaseKey = curRelKey;
      cx.spawn(async () => {
        await Promise.all([
          clearAllWorkers(snap.info?.machine ?? null, `Release ${curVer || "baru"} selesai`, snap),
          clearReleasedNotes(snap, { reason: `Release ${curVer || "baru"}` }),
        ]);
      });
    } else {
      this.lastReleaseKey = curRelKey;
    }

    for (const cf of snap.conflicts ?? []) {
      if (cf.status === "open" && !this.seenConflicts.has(cf.id)) {
        this.seenConflicts.add(cf.id);
        notify({
          title: `Worker Conflict: ${cf.target}`,
          body: cf.summary || "Klik DISCUSS FIX di Dashboard untuk bahas penyelesaiannya.",
          level: "warning",
          timeout: 6000,
        });
      }
    }

    // Auto-dispatch newly created Verifier follow-up tasks (sourceVerifierTask: Cxx) straight to an idle matching Track A/B worker!
    const followups = (snap.tasks ?? []).filter(
      (tk) =>
        Boolean(tk.sourceVerifierTask) &&
        tk.status === "pending" &&
        !tk.locked &&
        !tk.synthetic &&
        !tk.unreleasedClaim &&
        (tk.track === "A" || tk.track === "B")
    );
    if (followups.length > 0 && !snap.scanOffline) {
      const dispatchedKey = "imdo.autoDispatchedFollowups";
      const curRaw = shared(dispatchedKey);
      const dispatchedMap = curRaw && typeof curRaw === "object" && !Array.isArray(curRaw) ? { ...curRaw } : {};
      const mk = snap.info?.machine ?? "local";
      const qCheck = checkQuotaReady(snap.info?.machine ?? null);
      if (qCheck.ok) {
        for (const tk of followups) {
          const fk = `${mk}|${tk.key || tk.id}`;
          if (dispatchedMap[fk]) continue;
          const candidate = (this.mergedWorkers ?? []).find(
            (w) => !w.unmanaged && w.track === tk.track && w.status !== "working" && w.status !== "blocked"
          );
          if (!candidate) continue;
          dispatchedMap[fk] = new Date().toISOString();
          setShared(dispatchedKey, dispatchedMap);
          cx.spawn(async () => {
            const ok = await sendTaskToWorker(candidate, tk, snap);
            if (ok) {
              notify({
                title: `Auto-assigned ${tk.id} -> ${candidate.name}`,
                body: `Temuan verifier ${tk.sourceVerifierTask} langsung dikirim ke Track ${tk.track}.`,
                level: "success",
                timeout: 4800,
              });
            } else {
              const latest = shared(dispatchedKey);
              if (latest && typeof latest === "object") {
                const next = { ...latest };
                delete next[fk];
                setShared(dispatchedKey, next);
              }
            }
          });
          // Dispatch one per cycle to stay well under exec limits & avoid race conditions
          break;
        }
      }
    }

    // Notify once when ALL follow-up tasks spawned from a blocked Verifier task (Cxx) are completed!
    const allTasks = snap.tasks ?? [];
    const byVerifier = new Map();
    for (const tk of allTasks) {
      if (!tk.sourceVerifierTask) continue;
      if (!byVerifier.has(tk.sourceVerifierTask)) byVerifier.set(tk.sourceVerifierTask, []);
      byVerifier.get(tk.sourceVerifierTask).push(tk);
    }
    this.notifiedReverify = this.notifiedReverify ?? new Set();
    for (const [cid, list] of byVerifier.entries()) {
      const cTask = allTasks.find((t) => t.id === cid && t.status === "blocked");
      if (cTask && list.length > 0 && list.every((x) => x.status === "completed") && !this.notifiedReverify.has(cid)) {
        this.notifiedReverify.add(cid);
        notify({
          title: `Siap Re-Verify ${cid}!`,
          body: `Semua follow-up (${list.map((x) => x.id).join(", ")}) sudah selesai.`,
          level: "success",
          timeout: 6000,
        });
      }
    }
  }

  render(cx) {
    const t = theme();

    // React immediately to cross-mod mutations (notes saved, option chosen, worker added) & project switches.
    // Execute queued account commands on the persistent dashboard copy so closing the dialog NEVER cancels them!
    if (this.role === "dashboard" && !checking()) {
      const cmd = shared(ACCOUNT_CMD_KEY);
      if (cmd && typeof cmd === "object" && cmd.id && cmd.id !== this.lastAccountCmdId) {
        this.lastAccountCmdId = cmd.id;
        cx.spawn(async () => {
          const mk = cmd.machine ?? null;
          if (cmd.action === "logout") {
            await logoutAgy(mk);
          } else if (cmd.action === "restart") {
            await restartAllAgyTerminals(mk, { skipLoginTab: true });
          } else if (cmd.action === "switch" || cmd.action === "login") {
            await startAgyLogin(mk, {
              noBrowser: Boolean(cmd.noBrowser),
              logoutFirst: Boolean(cmd.logoutFirst),
              restartAfter: cmd.restartAfter !== false,
            });
          }
        });
      }
      const dCmd = shared(DEPLOY_CMD_KEY);
      if (dCmd && typeof dCmd === "object" && dCmd.id && dCmd.id !== this.lastDeployCmdId) {
        this.lastDeployCmdId = dCmd.id;
        cx.spawn(async () => {
          await triggerDeploy(dCmd.mode || "prepare", this.snapshot, this.mergedWorkers, dCmd.env ?? null, { clearNotes: dCmd.clearNotes !== false });
        });
      }
    }

    const rev = Number(shared(REV_KEY) ?? 0);
    const snapSeq = Number(shared(SNAP_SEQ_KEY) ?? 0);
    const curDir = resolveProjectDir().dir;
    const curMachine = getActiveMachine();
    const curMachineKey = activeMachineKey(curMachine);

    // Non-leader views adopt the leader's published snapshot instantly with ZERO extra exec calls!
    const isNoteDialog = this.role === "dialog" && (this.dialogKind === "add_note" || this.dialogKind === "edit_note");
    if (!checking() && snapSeq !== this.lastSnapSeq) {
      this.lastSnapSeq = snapSeq;
      const sharedSnap = getSharedSnapshot();
      if (sharedSnap) {
        if (isNoteDialog) {
          // Keep snapshot data fresh quietly without rebuilding mergedWorkers/UI while user is typing a note!
          this.snapshot = sharedSnap;
        } else {
          this.applySnapshot(sharedSnap);
          if (this.role === "dashboard") {
            this.processDashboardSnapshotEffects(cx);
          }
        }
      }
    }

    if (!checking() && (rev !== this.lastRev || curDir !== this.lastDir || curMachineKey !== this.lastMachine)) {
      const machineChanged = curMachineKey !== this.lastMachine;
      this.lastRev = rev;
      this.lastDir = curDir;
      this.lastMachine = curMachineKey;
      if (this.isLeader) {
        this.reload(cx, { force: true });
      }
      if (this.role === "dashboard" && machineChanged) {
        cx.spawn(async () => {
          await Promise.all([
            refreshQuota({ force: true, machine: curMachine }),
            refreshModels(curMachine),
          ]);
        });
      }
    }

    // Always re-correlate configured workers with live Herdr agents() on every render.
    this.mergedWorkers = mergeLiveWorkers(this.snapshot?.workers ?? defaultWorkers(), this.snapshot?.tasks ?? []);

    switch (this.role) {
      case "workers":
        return renderWorkersSidebar(this, t);
      case "tabs":
        return renderTabsBar(this, t);
      case "pane":
        return renderPaneHeader(this, t);
      case "dashboard":
        return renderDashboard(this, t);
      case "kanban":
        return renderKanbanView(this, t);
      case "discuss":
        return renderDiscussView(this, t);
      case "flow":
        return renderFlowView(this, t);
      case "logs":
        return renderLogsView(this, t);
      case "dialog":
      default:
        return renderDialog(this, t);
    }
  }
}
