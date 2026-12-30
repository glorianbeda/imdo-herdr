import { View } from "gpui-kit";
import { InputState, TextareaState } from "gpui-base";
import { props, theme, shared, window, checking, notify, closeOverlay } from "herdr";
import { getRetryQueue, getNoteDraft, saveNoteDraft, clearAllWorkers, ACCOUNT_CMD_KEY, DEPLOY_CMD_KEY, logoutAgy, startAgyLogin, restartAllAgyTerminals, triggerDeploy } from "./actions.js";
import { loadSnapshot, mergeLiveWorkers, defaultWorkers, defaultState, resolveProjectDir, REV_KEY } from "./state.js";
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
    this.lastRev = -1;
    this.lastDir = "";
    this.lastMachine = "";
    this.lastAccountCmdId = String(shared(ACCOUNT_CMD_KEY)?.id ?? "");
    this.lastDeployCmdId = String(shared(DEPLOY_CMD_KEY)?.id ?? "");
    this.dlgDeployConfirmStep = 1;
    this.notePriority = "med";
    this.dlgTrack = "A";
    this.logKindFilter = "all";
    this.logWorkerFilter = "all";
    this.seenConflicts = new Set();
    this.snapshot = {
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
    this.mergedWorkers = mergeLiveWorkers(this.snapshot.workers, []);

    if (this.role === "dialog") {
      const kind = props()?.kind ?? "add_note";
      const isEditNote = kind === "edit_note";
      const editNoteObj = isEditNote ? (props()?.note ?? null) : null;
      const draft = getNoteDraft();
      const targetW = props()?.worker ?? null;
      this.notePriority = isEditNote ? (editNoteObj?.priority || "med") : (draft.priority || "med");
      this.noteTitleInput = InputState.new({
        placeholder: "Contoh: Animasi shuffle kartu lebih halus...",
        value: isEditNote ? (editNoteObj?.title ?? "") : (draft.title || ""),
      });
      this.noteBodyInput = TextareaState.new({
        placeholder: "Tulis catatan mentah atau ide perbaikan selengkapnya...\n(Shift+Enter untuk baris baru, Ctrl+Enter untuk simpan)",
        value: isEditNote ? (editNoteObj?.body ?? "") : (draft.body || ""),
        rows: 12,
      });
      this.dlgName = InputState.new({
        placeholder: "e.g. Kira",
        value: kind === "edit_worker" ? (targetW?.name ?? "") : "",
      });
      this.dlgRole = InputState.new({
        placeholder: "e.g. Frontend Architect",
        value: kind === "edit_worker" ? (targetW?.label ?? "") : "",
      });
      this.dlgTrack = kind === "edit_worker" ? (targetW?.track ?? "A") : "A";
      this.dlgDirInput = InputState.new({ placeholder: "/home/gbeda/Development/my-project" });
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
        if (!isEditNote) {
          // Persist draft automatically on every keystroke so closing the modal NEVER loses your work!
          this.noteTitleInput.on("change", () => {
            saveNoteDraft({ title: this.noteTitleInput.value() });
          });
          this.noteBodyInput.on("change", () => {
            saveNoteDraft({ body: this.noteBodyInput.value() });
          });
        }
        this.noteTitleInput.on("submit", (_e, cx) => {
          this.noteBodyInput.focus();
          cx.notify();
        });
        // IMPORTANT: Do NOT bind noteBodyInput.on("submit") — GPUI Textarea fires it on Shift+Enter and closed the modal!
        if (isEditNote || (draft.title && !draft.body)) this.noteBodyInput.focus();
        else this.noteTitleInput.focus();
      }
    }

    if (checking()) return;

    this.reload(cx);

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

    // Gentle disk state sync for active views.
    if (this.role !== "pane") {
      cx.timer.every(8000, (cx) => {
        if (window()?.visible === false) return;
        this.reload(cx);
      });
    }
  }

  async reloadAsync() {
    try {
      const snap = await loadSnapshot();
      const prevRelKey = this.lastReleaseKey;
      const curRelCount = Array.isArray(snap.state?.releases) ? snap.state.releases.length : 0;
      const curVer = String(snap.state?.current_version ?? "");
      const curRelKey = `${snap.info?.machine ?? "local"}|${curVer}|${curRelCount}`;
      this.snapshot = snap;
      this.lastDir = snap.info?.dir ?? "";
      this.mergedWorkers = mergeLiveWorkers(snap.workers, snap.tasks);

      // Auto-clear ALL idle/done workers whenever a NEW release version is published!
      if (this.role === "dashboard" && !checking()) {
        if (prevRelKey && prevRelKey.startsWith(`${snap.info?.machine ?? "local"}|`) && prevRelKey !== curRelKey) {
          this.lastReleaseKey = curRelKey;
          await clearAllWorkers(snap.info?.machine ?? null, `Release ${curVer || "baru"} selesai`);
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
      }
    } catch {
      // keep previous snapshot
    }
  }

  reload(cx) {
    if (!cx || checking()) return;
    cx.spawn(async (cx) => {
      await this.reloadAsync();
      cx.notify();
    });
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
          await triggerDeploy(dCmd.mode || "prepare", this.snapshot, this.mergedWorkers, dCmd.env ?? null);
        });
      }
    }

    const rev = Number(shared(REV_KEY) ?? 0);
    const curDir = resolveProjectDir().dir;
    const curMachine = getActiveMachine();
    const curMachineKey = activeMachineKey(curMachine);
    if (!checking() && (rev !== this.lastRev || curDir !== this.lastDir || curMachineKey !== this.lastMachine)) {
      const machineChanged = curMachineKey !== this.lastMachine;
      this.lastRev = rev;
      this.lastDir = curDir;
      this.lastMachine = curMachineKey;
      this.reload(cx);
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
