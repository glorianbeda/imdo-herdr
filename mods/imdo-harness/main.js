import { View } from "gpui-kit";
import { InputState, TextareaState } from "gpui-base";
import { props, theme, shared, window, checking, notify, closeOverlay } from "herdr";
import { addRawNote, getRetryQueue } from "./actions.js";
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
      state: defaultState(),
      tasks: [],
      trackers: [],
      activeFolder: null,
    };
    this.mergedWorkers = mergeLiveWorkers(this.snapshot.workers, []);

    if (this.role === "dialog") {
      this.noteTitleInput = InputState.new({ placeholder: "Contoh: Animasi shuffle kartu lebih halus..." });
      this.noteBodyInput = TextareaState.new({ placeholder: "Tulis catatan mentah atau ide perbaikan selengkapnya...\n(Shift+Enter untuk baris baru, Enter untuk langsung simpan)", rows: 12 });
      this.dlgName = InputState.new({ placeholder: "e.g. Kira" });
      this.dlgRole = InputState.new({ placeholder: "e.g. Frontend Architect" });
      this.dlgDirInput = InputState.new({ placeholder: "/home/gbeda/Development/my-project" });
      this.dlgModelScope = props()?.scope ?? "default";
      if ((props()?.kind ?? "add_note") === "add_note") {
        this.noteTitleInput.on("submit", (_e, cx) => {
          this.noteBodyInput.focus();
          cx.notify();
        });
        this.noteBodyInput.on("submit", (_e, cx) => {
          const title = this.noteTitleInput.value();
          const body = this.noteBodyInput.value().replace(/\n+$/, "");
          if (!title.trim() && !body.trim()) return;
          cx.spawn(async () => {
            await addRawNote({ title, body, priority: this.notePriority }, this.snapshot);
            const ov = props()?.overlay;
            if (ov) closeOverlay(ov);
          });
        });
        this.noteTitleInput.focus();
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
      this.snapshot = snap;
      this.lastDir = snap.info?.dir ?? "";
      this.mergedWorkers = mergeLiveWorkers(snap.workers, snap.tasks);
      if (this.role === "dashboard" && !checking()) {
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
