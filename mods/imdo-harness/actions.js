import { run, hc, exec, notify, shared, setShared, agents, panes, spaces, openOverlay, pickFiles } from "herdr";
import { writeImdoJson, bumpRev, setPendingOption, clearPendingOptionsFor, ACTIVE_VIEW_KEY, SELECTED_DISC_KEY } from "./state.js";
import { resolveModelForTrack, shortModelLabel, getQuota, refreshQuota, refreshModels } from "./quota.js";
import { formatResetCountdown } from "./ui.js";

export const RUN_MODE_KEY = "imdo.runMode"; // "reuse" (default) | "headless"
export const RETRY_QUEUE_KEY = "imdo.retryQueue";
export const NOTE_DRAFT_KEY = "imdo.noteDraft";
export const ACCOUNT_CMD_KEY = "imdo.accountCmd";
export const DEPLOY_CMD_KEY = "imdo.deployCmd";
export const DEPLOY_CFG_KEY = "imdo.deployCfg";

function deployCfgKeyFor(snapshot) {
  return `${snapshot?.info?.machine ?? "local"}|${snapshot?.info?.projectName ?? "global"}`;
}

/** Resolves effective deployment environments for the active project (auto-detected + user override). */
export function resolveDeployEnvs(snapshot) {
  const key = deployCfgKeyFor(snapshot);
  const all = shared(DEPLOY_CFG_KEY);
  const override = all && typeof all === "object" ? all[key] : null;
  const det = snapshot?.deployEnvs ?? { hasDev: false, devHint: "", hasProd: false, prodHint: "" };
  const topology = override?.topology ?? "auto"; // "auto" | "dev_only" | "prod_only" | "both"

  let hasDev = det.hasDev;
  let hasProd = det.hasProd;
  if (topology === "dev_only") { hasDev = true; hasProd = false; }
  else if (topology === "prod_only") { hasDev = false; hasProd = true; }
  else if (topology === "both") { hasDev = true; hasProd = true; }

  const devCmd = override?.devCmd?.trim() || det.devHint || "/deploy";
  const prodCmd = override?.prodCmd?.trim() || det.prodHint || "/deploy-prod";
  const available = [];
  if (hasDev) available.push("dev");
  if (hasProd) available.push("prod");
  available.push("none");

  const savedEnv = override?.selectedEnv;
  const selectedEnv = savedEnv && available.includes(savedEnv)
    ? savedEnv
    : hasDev
      ? "dev"
      : hasProd
        ? "prod"
        : "none";

  return { topology, hasDev, hasProd, devCmd, prodCmd, available, selectedEnv };
}

export function updateDeployCfg(snapshot, patch) {
  const key = deployCfgKeyFor(snapshot);
  const all = shared(DEPLOY_CFG_KEY);
  const curMap = all && typeof all === "object" && !Array.isArray(all) ? { ...all } : {};
  curMap[key] = { ...(curMap[key] ?? {}), ...patch };
  setShared(DEPLOY_CFG_KEY, curMap);
}

/** Sends an account action to the persistent Dashboard view so closing the dialog never cancels async tasks! */
export function queueAccountCmd(spec) {
  setShared(ACCOUNT_CMD_KEY, { ...spec, id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}` });
}

/** Sends a confirmed deploy action to the persistent Dashboard view so closing the dialog never cancels async tasks! */
export function queueDeployCmd(spec) {
  setShared(DEPLOY_CMD_KEY, { ...spec, id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}` });
}

/** Opens the mandatory 2-step double-confirm popup before ANY deployer action (prepare / minor / major / deploy). */
export function requestDeployConfirm(mode, snapshot, envOverride = null) {
  const envCfg = resolveDeployEnvs(snapshot);
  const targetEnv = envOverride ?? envCfg.selectedEnv ?? "none";
  const tasks = snapshot?.tasks ?? [];
  const pendingTasks = tasks.filter((t) => t.status !== "completed" && t.status !== "removed");
  const realPending = pendingTasks.filter((t) => !(t.synthetic && t.source === "worker"));
  const staleWorkerTasks = pendingTasks.filter((t) => t.synthetic && t.source === "worker");
  const unreleasedClaims = snapshot?.unreleasedClaims ?? [];
  const deployCmd = targetEnv === "dev" ? envCfg.devCmd : targetEnv === "prod" ? envCfg.prodCmd : null;
  openOverlay({
    mod: "imdo-harness",
    kind: "dialog",
    modal: true,
    width: 480,
    height: 468,
    props: {
      role: "dialog",
      kind: "confirm_deploy",
      mode,
      targetEnv,
      deployCmd,
      machine: snapshot?.info?.machine ?? null,
      projectName: snapshot?.info?.projectName ?? "workspace",
      currentVersion: snapshot?.state?.current_version ?? "v0.1.0",
      totalTasks: tasks.filter((t) => t.status !== "removed").length,
      pendingCount: realPending.length,
      pendingIds: realPending.slice(0, 8).map((t) => t.id),
      staleWorkerCount: staleWorkerTasks.length,
      staleWorkerIds: staleWorkerTasks.slice(0, 6).map((t) => `${t.id} (${t.staleWorker || t.assignee})`),
      unreleasedClaimsCount: unreleasedClaims.length,
      scanOffline: Boolean(snapshot?.scanOffline),
      scanError: snapshot?.scanError ?? null,
    },
  });
}

export function getNoteDraft() {
  const d = shared(NOTE_DRAFT_KEY);
  return d && typeof d === "object"
    ? {
        title: String(d.title ?? ""),
        body: String(d.body ?? ""),
        priority: String(d.priority ?? "med"),
        attachments: Array.isArray(d.attachments) ? d.attachments : [],
      }
    : { title: "", body: "", priority: "med", attachments: [] };
}

export function saveNoteDraft(patch) {
  const cur = getNoteDraft();
  setShared(NOTE_DRAFT_KEY, { ...cur, ...patch, updatedAt: Date.now() });
}

export function clearNoteDraft() {
  setShared(NOTE_DRAFT_KEY, { title: "", body: "", priority: "med", attachments: [], updatedAt: 0 });
}

export function hasNoteDraft() {
  const d = getNoteDraft();
  return Boolean(d.title.trim() || d.body.trim() || (Array.isArray(d.attachments) && d.attachments.length > 0));
}

export function getEditNoteDraft(noteId) {
  if (!noteId) return null;
  const key = `imdo.editDraft.${noteId}`;
  const d = shared(key);
  return d && typeof d === "object" ? d : null;
}

export function saveEditNoteDraft(noteId, patch) {
  if (!noteId) return;
  const key = `imdo.editDraft.${noteId}`;
  const cur = getEditNoteDraft(noteId) ?? {};
  setShared(key, { ...cur, ...patch, updatedAt: Date.now() });
}

export function clearEditNoteDraft(noteId) {
  if (!noteId) return;
  setShared(`imdo.editDraft.${noteId}`, null);
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|svg)$/i;

function localAttachmentsDir(snapshot) {
  const info = snapshot?.info;
  if (!info) return null;
  return info.remote ? `${info.dir}/attachments` : `${info.dir}/.imdo/attachments`;
}

/** Copies a local image file into local attachments dir AND uploads it to VPS remote (.imdo/attachments/) when remote! */
export async function attachLocalImage(localSrcPath, snapshot, displayName = null) {
  const src = String(localSrcPath ?? "").trim();
  if (!src) return { ok: false, reason: "empty_path" };
  const origName = (displayName || src.split("/").pop() || "image.png").replace(/[^a-zA-Z0-9._-]/g, "_");
  const extMatch = origName.match(/\.([a-zA-Z0-9]+)$/);
  const ext = (extMatch ? extMatch[1] : "png").toLowerCase();
  if (!IMAGE_EXT_RE.test(`.${ext}`)) {
    return { ok: false, reason: "not_image" };
  }
  const localDir = localAttachmentsDir(snapshot);
  if (!localDir) return { ok: false, reason: "no_dir" };

  const uniqueName = `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
  const localDst = `${localDir}/${uniqueName}`;
  let sizeBytes = 0;

  try {
    const cpRes = await exec(
      "bash",
      [
        "-c",
        'mkdir -p "$2" && cp -f "$1" "$3" && (stat -c %s "$3" 2>/dev/null || wc -c < "$3")',
        "_",
        src,
        localDir,
        localDst,
      ],
      { timeout: 10000 }
    );
    if (typeof cpRes.code === "number" && cpRes.code !== 0) {
      return { ok: false, reason: (cpRes.stderr || "copy_failed").trim() };
    }
    sizeBytes = parseInt(String(cpRes.stdout ?? "0").trim(), 10) || 0;
  } catch (e) {
    return { ok: false, reason: String(e?.message ?? e).slice(0, 100) };
  }

  const info = snapshot?.info;
  let remotePath = localDst;
  let uploaded = true;
  let uploadError = null;
  if (info?.remote && info?.machine && info?.remoteFolder) {
    const rDir = `${info.remoteFolder.replace(/\/$/, "")}/.imdo/attachments`;
    remotePath = `${rDir}/${uniqueName}`;
    try {
      // Stream binary directly over stdin (zero MAX_ARG_STRLEN limit — works for 139KB, 5MB, 20MB+ images!)
      const upRes = await exec(
        "bash",
        [
          "-c",
          `hc exec --on "$1" --stdin sh -c 'mkdir -p "$1" && cat > "$1/$2"' _ "$2" "$3" < "$4"`,
          "_",
          info.machine,
          rDir,
          uniqueName,
          localDst,
        ],
        { timeout: 30000 }
      );
      if (typeof upRes.code === "number" && upRes.code !== 0) {
        uploaded = false;
        uploadError = (upRes.stderr || upRes.stdout || `exit ${upRes.code}`).trim().slice(0, 120);
        remotePath = localDst;
      }
    } catch (e) {
      uploaded = false;
      uploadError = String(e?.message ?? e).slice(0, 120);
      remotePath = localDst;
    }
  }

  return {
    ok: true,
    uploadError,
    attachment: {
      id: `ATT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`.toUpperCase(),
      name: origName,
      filename: uniqueName,
      path: remotePath,
      local_path: localDst,
      size: sizeBytes,
      remote: Boolean(info?.remote && uploaded),
      uploaded,
      created_at: new Date().toISOString(),
    },
  };
}

/** Retries uploading an existing LOCAL attachment to the active remote VPS via binary stdin streaming. */
export async function retryUploadAttachment(att, snapshot) {
  const info = snapshot?.info;
  if (!info?.remote || !info?.machine || !info?.remoteFolder || !att?.local_path) {
    return { ok: false, attachment: att, reason: "no_remote_or_local_file" };
  }
  const uniqueName = att.filename || `img-${Date.now().toString(36)}.png`;
  const rDir = `${info.remoteFolder.replace(/\/$/, "")}/.imdo/attachments`;
  const remotePath = `${rDir}/${uniqueName}`;
  try {
    const upRes = await exec(
      "bash",
      [
        "-c",
        `hc exec --on "$1" --stdin sh -c 'mkdir -p "$1" && cat > "$1/$2"' _ "$2" "$3" < "$4"`,
        "_",
        info.machine,
        rDir,
        uniqueName,
        att.local_path,
      ],
      { timeout: 30000 }
    );
    if (typeof upRes.code === "number" && upRes.code !== 0) {
      const errMsg = (upRes.stderr || upRes.stdout || `exit ${upRes.code}`).trim().slice(0, 100);
      notify({ title: "Retry upload gagal", body: errMsg, level: "error", timeout: 4000 });
      return { ok: false, attachment: att, reason: errMsg };
    }
    const updated = { ...att, filename: uniqueName, path: remotePath, remote: true, uploaded: true };
    notify({ title: "Berhasil diupload ke VPS", body: `${att.name} -> .imdo/attachments/`, level: "success", timeout: 2600 });
    return { ok: true, attachment: updated };
  } catch (e) {
    const errMsg = String(e?.message ?? e).slice(0, 100);
    notify({ title: "Retry upload gagal", body: errMsg, level: "error", timeout: 4000 });
    return { ok: false, attachment: att, reason: errMsg };
  }
}

/** Opens the local OS file picker (even when connected to a remote VPS!) and uploads chosen images. */
export async function pickImagesForNote(snapshot) {
  let picked = null;
  try {
    picked = await pickFiles({ prompt: "Pilih Gambar", multiple: true });
  } catch (e) {
    notify({ title: "Gagal membuka browser file", body: String(e?.message ?? e).slice(0, 90), level: "error", timeout: 3500 });
    return [];
  }
  if (!Array.isArray(picked) || picked.length === 0) return [];

  const added = [];
  let skipped = 0;
  let failed = 0;
  for (const fp of picked) {
    const res = await attachLocalImage(fp, snapshot);
    if (res.ok && res.attachment) added.push(res.attachment);
    else if (res.reason === "not_image") skipped += 1;
    else failed += 1;
  }
  if (added.length > 0) {
    const vpsCount = added.filter((a) => a.remote).length;
    notify({
      title: `${added.length} gambar dilampirkan`,
      body: vpsCount > 0 ? `${vpsCount} diupload ke VPS (.imdo/attachments/).` : "Disimpan di .imdo/attachments/.",
      level: "success",
      timeout: 2800,
    });
  } else if (skipped > 0) {
    notify({ title: "File bukan gambar", body: "Pilih file .png / .jpg / .webp / .gif / .svg.", level: "warning", timeout: 3000 });
  } else if (failed > 0) {
    notify({ title: "Gagal melampirkan gambar", body: "Cek izin file atau koneksi VPS.", level: "error", timeout: 3500 });
  }
  return added;
}

/** Checks local Wayland/X11 clipboard for an image (silent when clipboard only holds text so Ctrl+V text paste keeps working!). */
export async function pasteImageFromClipboard(snapshot, { silentIfNoImage = true } = {}) {
  const localDir = localAttachmentsDir(snapshot);
  if (!localDir) return { ok: false, reason: "no_dir" };

  const script = `
    set -u
    OUT_DIR="$1"
    mkdir -p "$OUT_DIR"
    MIME=""
    EXT="png"
    TMP=""
    if command -v wl-paste >/dev/null 2>&1; then
      TYPES=$(wl-paste --list-types 2>/dev/null || true)
      for t in image/png image/jpeg image/webp image/gif; do
        if printf '%s\\n' "$TYPES" | grep -qx "$t"; then
          MIME="$t"
          break
        fi
      done
      if [ -n "$MIME" ]; then
        case "$MIME" in
          image/jpeg) EXT="jpg" ;;
          image/webp) EXT="webp" ;;
          image/gif) EXT="gif" ;;
          *) EXT="png" ;;
        esac
        TMP="$OUT_DIR/.paste-$$.$EXT"
        if ! wl-paste --type "$MIME" > "$TMP" 2>/dev/null || [ ! -s "$TMP" ]; then
          rm -f "$TMP"
          echo "NO_IMAGE"
          exit 0
        fi
      fi
    fi
    if [ -z "$TMP" ] && command -v xclip >/dev/null 2>&1; then
      TYPES=$(xclip -selection clipboard -t TARGETS -o 2>/dev/null || true)
      for t in image/png image/jpeg image/webp image/gif; do
        if printf '%s\\n' "$TYPES" | grep -qx "$t"; then
          MIME="$t"
          break
        fi
      done
      if [ -n "$MIME" ]; then
        case "$MIME" in
          image/jpeg) EXT="jpg" ;;
          image/webp) EXT="webp" ;;
          image/gif) EXT="gif" ;;
          *) EXT="png" ;;
        esac
        TMP="$OUT_DIR/.paste-$$.$EXT"
        if ! xclip -selection clipboard -t "$MIME" -o > "$TMP" 2>/dev/null || [ ! -s "$TMP" ]; then
          rm -f "$TMP"
          echo "NO_IMAGE"
          exit 0
        fi
      fi
    fi
    if [ -z "$TMP" ]; then
      echo "NO_IMAGE"
      exit 0
    fi
    echo "OK||$TMP||clipboard.$EXT"
  `;
  try {
    const res = await exec("bash", ["-c", script, "_", localDir], { timeout: 8000 });
    const line = String(res.stdout ?? "").trim().split("\n").pop() || "";
    if (!line.startsWith("OK||")) {
      if (!silentIfNoImage) {
        notify({ title: "Clipboard tidak berisi gambar", body: "Copy screenshot/gambar dulu lalu tekan Ctrl+V.", level: "info", timeout: 2500 });
      }
      return { ok: false, reason: "no_image" };
    }
    const [, tmpPath, dispName] = line.split("||");
    const attached = await attachLocalImage(tmpPath, snapshot, dispName || "clipboard.png");
    await exec("rm", ["-f", tmpPath], { timeout: 3000 }).catch(() => {});
    if (attached.ok && attached.attachment) {
      if (snapshot?.info?.remote && !attached.attachment.uploaded) {
        notify({
          title: "Disimpan lokal (upload VPS gagal)",
          body: attached.uploadError || "Klik badge LOCAL pada gambar untuk coba upload ulang.",
          level: "warning",
          timeout: 4500,
        });
      } else {
        notify({
          title: "Gambar dari clipboard dilampirkan",
          body: attached.attachment.remote ? "Langsung diupload ke VPS (.imdo/attachments/)." : "Disimpan ke .imdo/attachments/.",
          level: "success",
          timeout: 2600,
        });
      }
    }
    return attached;
  } catch (e) {
    if (!silentIfNoImage) {
      notify({ title: "Gagal membaca clipboard", body: String(e?.message ?? e).slice(0, 90), level: "error", timeout: 3000 });
    }
    return { ok: false, reason: String(e?.message ?? e).slice(0, 90) };
  }
}

export async function openAttachmentLocal(att) {
  const target = att?.local_path || (!att?.remote ? att?.path : null);
  if (!target) {
    notify({ title: "Gambar hanya ada di VPS", body: String(att?.path || ""), level: "info", timeout: 3000 });
    return;
  }
  await exec("xdg-open", [target], { timeout: 4000 }).catch(() => {});
}

async function cleanupAttachmentFiles(attachments, snapshot) {
  if (!Array.isArray(attachments) || attachments.length === 0) return;
  const info = snapshot?.info;
  const localPaths = [];
  const remoteNames = [];
  for (const a of attachments) {
    if (!a) continue;
    if (a.local_path) localPaths.push(String(a.local_path));
    if (info?.remote && a.filename && /^[a-zA-Z0-9._-]+$/.test(String(a.filename))) {
      remoteNames.push(String(a.filename));
    }
  }
  if (localPaths.length > 0) {
    await exec("rm", ["-f", ...localPaths], { timeout: 5000 }).catch(() => {});
  }
  if (info?.remote && info?.machine && info?.remoteFolder && remoteNames.length > 0) {
    const rDir = `${info.remoteFolder.replace(/\/$/, "")}/.imdo/attachments`;
    const quoted = remoteNames.map((n) => `'${rDir}/${n}'`).join(" ");
    await exec("bash", ["-c", `hc exec --on "$1" "rm -f ${quoted}"`, "_", info.machine], { timeout: 8000 }).catch(() => {});
  }
}

/** Clears released/completed/planned notes (and their planned discussions + attachments). Keeps fresh raw/discussing notes unless includeRaw=true! */
export async function clearReleasedNotes(snapshot, { includeRaw = false, reason = "Release selesai" } = {}) {
  if (!snapshot) return { clearedNotes: 0, clearedDiscs: 0 };
  const notes = Array.isArray(snapshot.notes) ? snapshot.notes : [];
  const discs = Array.isArray(snapshot.discussions) ? snapshot.discussions : [];

  const isRemovableNote = (n) => {
    const st = String(n?.status ?? "raw").toLowerCase();
    return includeRaw ? true : (st === "done" || st === "planned");
  };
  const removedNotes = notes.filter(isRemovableNote);
  const keptNotes = notes.filter((n) => !isRemovableNote(n));
  const removedNoteIds = new Set(removedNotes.map((n) => n.id));

  const isRemovableDisc = (d) => {
    if (includeRaw) return true;
    const st = String(d?.status ?? "").toLowerCase();
    return st === "planned" || (d.note_id && removedNoteIds.has(d.note_id));
  };
  const removedDiscs = discs.filter(isRemovableDisc);
  const keptDiscs = discs.filter((d) => !isRemovableDisc(d));

  if (removedNotes.length === 0 && removedDiscs.length === 0) {
    return { clearedNotes: 0, clearedDiscs: 0 };
  }

  snapshot.notes = keptNotes;
  snapshot.discussions = keptDiscs;
  await Promise.all([
    writeImdoJson("notes.json", { version: 1, notes: keptNotes }, snapshot.info),
    writeImdoJson("discussions.json", { version: 1, discussions: keptDiscs }, snapshot.info),
  ]);

  const toDeleteAtts = removedNotes.flatMap((n) => (Array.isArray(n.attachments) ? n.attachments : []));
  if (toDeleteAtts.length > 0) {
    await cleanupAttachmentFiles(toDeleteAtts, snapshot);
  }

  await appendEvent(
    {
      kind: "note",
      worker: "system",
      status: "completed",
      message: `${reason}: cleared ${removedNotes.length} notes & ${removedDiscs.length} discussions (${keptNotes.length} active kept)`,
    },
    snapshot
  );
  notify({
    title: `${removedNotes.length} notes lama dibersihkan`,
    body: keptNotes.length > 0 ? `${keptNotes.length} note aktif/raw tetap aman.` : "Inbox notes kembali bersih.",
    level: "success",
    timeout: 3600,
  });
  return { clearedNotes: removedNotes.length, clearedDiscs: removedDiscs.length };
}

export function getRetryQueue() {
  const q = shared(RETRY_QUEUE_KEY);
  return Array.isArray(q) ? q : [];
}

export function enqueueRetry(item) {
  const cur = getRetryQueue().filter((x) => !(x.taskId === item.taskId && x.machine === item.machine));
  setShared(RETRY_QUEUE_KEY, [{ ...item, queuedAt: new Date().toISOString() }, ...cur].slice(0, 20));
}

export function removeRetry(taskId, machine = null) {
  const cur = getRetryQueue().filter((x) => !(x.taskId === taskId && (machine === null || x.machine === machine)));
  setShared(RETRY_QUEUE_KEY, cur);
}

export function clearRetryQueue() {
  setShared(RETRY_QUEUE_KEY, []);
}

/** Checks whether the active machine's Antigravity quota has room to start a task. */
export function checkQuotaReady(machine = null) {
  const q = getQuota(machine);
  const buckets = Array.isArray(q?.buckets) ? q.buckets : [];
  if (buckets.length === 0) return { ok: true, bucket: null };
  const exhausted = buckets.find((b) => typeof b.pct === "number" && b.pct <= 2);
  if (exhausted) {
    return {
      ok: false,
      bucket: exhausted,
      pct: exhausted.pct,
      window: exhausted.window || exhausted.name,
      resetTime: exhausted.resetTime || null,
      countdown: formatResetCountdown(exhausted.resetTime),
      account: q.accountEmail || null,
    };
  }
  return { ok: true, bucket: null };
}

export function getRunMode() {
  return shared(RUN_MODE_KEY) === "headless" ? "headless" : "reuse";
}

function machineOf(addr) {
  if (!addr || typeof addr !== "string") return null;
  const i = addr.indexOf("/");
  return i > 0 ? addr.slice(0, i) : null;
}

function normFolder(p) {
  return String(p ?? "").trim().replace(/\/+$/, "");
}

function agentCwd(agent) {
  if (!agent) return "";
  if (agent.cwd) return normFolder(agent.cwd);
  const pn = panes().find((p) => p.pane === agent.pane || p.terminal === agent.address);
  return normFolder(pn?.cwd);
}

/** Finds an existing IDLE live agent tab on the active machine AND matching project folder so dev tasks NEVER reuse a prod tab! */
function findReusableAgent(worker, targetMachine, trackHint = null, expectedFolder = null) {
  const list = agents();
  const wName = String(worker?.name ?? "").toLowerCase();
  const tHint = String(trackHint || worker?.track || "").toLowerCase();
  const wantDir = normFolder(expectedFolder);

  const onMachine = list.filter((a) => {
    if (machineOf(a.address) !== (targetMachine ?? null)) return false;
    if (a.status !== "idle" && a.status !== "done") return false;
    if (wantDir) {
      const cwd = agentCwd(a);
      // Strict project-folder boundary: refuse reusing a tab from a DIFFERENT repo/env (e.g. mainpoker-prod vs mainpoker-dev)!
      if (!cwd || cwd !== wantDir) return false;
    }
    return true;
  });
  // 1. Exact worker terminal match
  if (worker?.terminal) {
    const exact = onMachine.find((a) => a.address === worker.terminal);
    if (exact) return exact;
  }
  // 2. Same worker name in tab/pane title
  if (wName) {
    const byName = onMachine.find((a) => {
      const tn = `${a.tab_name ?? ""} ${a.pane_name ?? ""}`.toLowerCase();
      return tn.includes(wName);
    });
    if (byName) return byName;
  }
  // 3. Same track/role tab (e.g. "discuss", "deploy")
  if (tHint && ["discuss", "deploy", "a", "b", "c"].includes(tHint)) {
    const byTrack = onMachine.find((a) => {
      const tn = (a.tab_name ?? "").toLowerCase();
      return tn.includes(`· ${tHint}`) || tn.endsWith(` ${tHint}`);
    });
    if (byTrack) return byTrack;
  }
  return null;
}

function nextId(items, prefix) {
  let max = 0;
  for (const it of items ?? []) {
    const m = String(it?.id ?? "").match(new RegExp(`^${prefix}(\\d+)$`, "i"));
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return `${prefix}${String(max + 1).padStart(2, "0")}`;
}

export function switchCenterView(viewId) {
  setShared(ACTIVE_VIEW_KEY, viewId);
  run("layout.select", { stack: "center-stack", child: viewId });
}

export function focusWorkerTerminal(worker) {
  if (!worker) return;
  switchCenterView("terminal-view");
  if (worker.terminal) {
    run("agent.focus", { terminal: worker.terminal });
  } else if (worker.pane) {
    run("pane.focus", { pane: worker.pane });
  }
}

/** Checks whether agy is currently signed in on the given machine (exit 0 = signed in). */
export async function checkAgyAuthStatus(targetMachine = null) {
  try {
    const res = await exec(
      "bash",
      ["-c", 'export PATH="$HOME/.local/bin:$PATH"; agy login --status'],
      { on: targetMachine || null, timeout: 10000 }
    );
    return { signedIn: res.code === 0, detail: (res.stdout || res.stderr || "").trim() };
  } catch (e) {
    return { signedIn: false, detail: String(e?.message ?? e).slice(0, 120) };
  }
}

/** Logs out Antigravity on the target machine via official `agy logout`. */
export async function logoutAgy(targetMachine = null) {
  try {
    const res = await exec(
      "bash",
      ["-c", 'export PATH="$HOME/.local/bin:$PATH"; agy logout'],
      { on: targetMachine || null, timeout: 15000 }
    );
    await refreshQuota({ force: true, machine: targetMachine });
    notify({
      title: res.code === 0 ? `Logged out (${targetMachine ?? "local"})` : "Logout warning",
      body: (res.stdout || res.stderr || "Credentials cleared.").trim().slice(0, 100),
      level: res.code === 0 ? "success" : "warning",
      timeout: 3500,
    });
    return res.code === 0;
  } catch (e) {
    notify({ title: "Logout failed", body: String(e?.message ?? e).slice(0, 100), level: "error", timeout: 4000 });
    return false;
  }
}

/** Cleanly exits & reopens every live `agy` agent tab on the target machine so all workers switch to the new account! */
export async function restartAllAgyTerminals(targetMachine = null, { skipLoginTab = true } = {}) {
  const mk = targetMachine ?? null;
  const activeSpace = spaces().find((s) => (s.machine ?? null) === mk && s.active) ?? spaces().find((s) => (s.machine ?? null) === mk) ?? null;
  const targets = agents().filter((a) => {
    if (machineOf(a.address) !== mk) return false;
    const isAgy = String(a.program?.key ?? a.app ?? "").toLowerCase().includes("antigravity") || String(a.app ?? "").toLowerCase().includes("agy");
    if (!isAgy) return false;
    if (skipLoginTab && /agy\s+login/i.test(a.tab_name ?? "")) return false;
    return true;
  });

  if (targets.length === 0) {
    notify({
      title: "Tidak ada terminal agy untuk di-restart",
      body: `Mesin ${mk ?? "local"} tidak punya tab agy aktif.`,
      level: "info",
      timeout: 3000,
    });
    return 0;
  }

  // Snapshot unique tabs (preserving tab name, space, and guessed track model)
  const seenTabs = new Set();
  const plan = [];
  const loginTabsToClose = [];
  for (const sp of spaces()) {
    if ((sp.machine ?? null) !== mk) continue;
    for (const tb of sp.tabs ?? []) {
      if (/^agy\s+login$/i.test(String(tb.name ?? "").trim())) {
        loginTabsToClose.push(tb.id);
      }
    }
  }
  for (const a of targets) {
    if (seenTabs.has(a.tab)) continue;
    seenTabs.add(a.tab);
    const tn = String(a.tab_name ?? "Agent");
    const trackMatch = tn.match(/·\s*(discuss|deploy|A|B|C)\b/i);
    const scope = trackMatch ? trackMatch[1].replace(/^a|b|c$/i, (m) => m.toUpperCase()).toLowerCase() : "default";
    const normScope = ["a", "b", "c"].includes(scope) ? scope.toUpperCase() : scope;
    const model = resolveModelForTrack(normScope);
    plan.push({
      tabId: a.tab,
      spaceId: a.space || activeSpace?.id || undefined,
      name: tn,
      model,
    });
  }

  // Close old agy tabs + leftover AGY Login tabs cleanly
  for (const item of plan) {
    run("tab.close", { id: item.tabId, confirmed: true });
  }
  for (const lid of loginTabsToClose) {
    run("tab.close", { id: lid, confirmed: true });
  }
  // Brief non-blocking yield so core finishes closing old tabs before reopening fresh ones
  await exec("bash", ["-c", "sleep 0.8"], { timeout: 3000 }).catch(() => {});

  for (const item of plan) {
    const argv = ["agy"];
    if (item.model) argv.push("--model", item.model);
    run("tab.new", {
      name: item.name,
      space: item.spaceId,
      argv,
      focus: false,
    });
  }

  await Promise.all([
    refreshQuota({ force: true, machine: mk }),
    refreshModels(mk),
  ]);
  notify({
    title: `Restarted ${plan.length} agent tab(s)`,
    body: `Semua terminal agy di ${mk ?? "local"} dibuka ulang dengan akun aktif baru.`,
    level: "success",
    timeout: 4500,
  });
  return plan.length;
}

/** Launches official `agy login` (or `--no-browser` for remote VPS) and optionally auto-restarts all agy tabs once signed in! */
export async function startAgyLogin(targetMachine = null, { noBrowser = false, logoutFirst = false, restartAfter = true } = {}) {
  const mk = targetMachine ?? null;
  if (logoutFirst) {
    await logoutAgy(mk);
  }
  const argv = noBrowser ? ["agy", "login", "--no-browser"] : ["agy", "login"];
  const activeSpace = spaces().find((s) => (s.machine ?? null) === mk && s.active) ?? spaces().find((s) => (s.machine ?? null) === mk) ?? null;

  run("tab.new", {
    name: "AGY Login",
    space: activeSpace?.id || undefined,
    argv,
    focus: true,
  });
  switchCenterView("terminal-view");
  notify({
    title: logoutFirst ? "Switching account..." : "Opening Antigravity login...",
    body: noBrowser ? "Buka URL di tab AGY Login lalu paste kodenya." : "Selesaikan login di browser lalu kembali ke Herdr.",
    level: "info",
    timeout: 5000,
  });

  if (restartAfter) {
    // Poll `agy login --status` gently until sign-in completes (max 3 min), then auto-restart all agy tabs!
    const prevEmail = getQuota(mk)?.accountEmail ?? null;
    void (async () => {
      for (let i = 0; i < 60; i++) {
        await exec("bash", ["-c", "sleep 3"], { timeout: 5000 }).catch(() => {});
        const st = await checkAgyAuthStatus(mk);
        if (st.signedIn) {
          const qNow = await refreshQuota({ force: true, machine: mk });
          // If logoutFirst, any signed-in result means login completed; otherwise trigger when email changed.
          if (logoutFirst || !prevEmail || (qNow?.accountEmail && qNow.accountEmail !== prevEmail)) {
            await restartAllAgyTerminals(mk, { skipLoginTab: true });
            return;
          }
        }
      }
    })();
  }
}

/** Automatically sends /clear to live idle/done tabs AND resets stale workers.json assignments (no active claims/locks) after a /release finishes! */
export async function clearAllWorkers(targetMachine = null, reason = "Release selesai", snapshot = null) {
  const list = agents().filter(
    (a) => machineOf(a.address) === (targetMachine ?? null) && (a.status === "idle" || a.status === "done")
  );
  let cleared = 0;
  for (const a of list) {
    try {
      await hc(["send", a.address, "/clear"]);
      cleared += 1;
    } catch {
      // skip unreachable/busy tab
    }
  }

  // Also clear stale worker slots in .imdo/workers.json whose task has NO active claim and NO lock (prevents ghost A01 reappearing post-release!).
  let resetSlots = 0;
  if (snapshot && Array.isArray(snapshot.workers)) {
    const activeClaimTasks = new Set(
      (snapshot.claims ?? [])
        .filter((c) => c && String(c.status ?? "active").toLowerCase() !== "released")
        .map((c) => String(c.task_id ?? "").toUpperCase())
        .filter(Boolean)
    );
    const lockedTasks = new Set(
      (snapshot.tasks ?? [])
        .filter((t) => t && t.locked && !t.staleLock)
        .map((t) => String(t.id ?? "").toUpperCase())
        .filter(Boolean)
    );
    const now = new Date().toISOString();
    const nextWorkers = snapshot.workers.map((w) => {
      if (!w) return w;
      const tid = String(w.current_task ?? "").toUpperCase();
      const ws = String(w.status ?? "idle").toLowerCase();
      const hasRealHold = Boolean(tid && (activeClaimTasks.has(tid) || lockedTasks.has(tid)));
      if ((ws !== "idle" && ws !== "done") || tid) {
        if (!hasRealHold) {
          resetSlots += 1;
          return { ...w, status: "idle", current_task: null, current_title: null, updated_at: now };
        }
      }
      return w;
    });
    if (resetSlots > 0) {
      snapshot.workers = nextWorkers;
      await writeImdoJson("workers.json", { version: 1, workers: nextWorkers }, snapshot.info);
    }
  }

  if (cleared > 0 || resetSlots > 0) {
    notify({
      title: `${reason} — ${cleared} tab /clear, ${resetSlots} worker reset`,
      body: "Konteks & status worker otomatis dibersihkan agar tidak muncul task hantu.",
      level: "success",
      timeout: 4500,
    });
  }
  return cleared + resetSlots;
}

export async function appendEvent(evt, snapshot) {
  const curEvents = Array.isArray(snapshot?.state?.events) ? snapshot.state.events : [];
  const entry = {
    id: `EV${Date.now().toString(36).slice(-5).toUpperCase()}`,
    at: new Date().toISOString(),
    kind: evt.kind ?? "info",
    worker: evt.worker ?? "system",
    node: evt.node ?? null,
    task: evt.task ?? null,
    model: evt.model ?? null,
    status: evt.status ?? "ok",
    message: evt.message ?? "",
    prompt: evt.prompt ? String(evt.prompt).slice(0, 600) : null,
  };
  const nextEvents = [entry, ...curEvents].slice(0, 120);
  const nextState = { ...(snapshot?.state ?? {}), events: nextEvents };
  if (snapshot) snapshot.state = nextState;
  await writeImdoJson("state.json", nextState, snapshot.info);
  return entry;
}

export async function spawnWorkerSession(worker, taskPrompt, snapshot, opts = {}) {
  const activeSpace = spaces().find((s) => s.active) ?? null;
  const targetMachine = snapshot?.info?.machine ?? activeSpace?.machine ?? null;
  // ALWAYS pass the exact target folder (including remoteFolder on VPS!) so tab.new NEVER falls back to another open space/prod!
  const targetFolder = normFolder(snapshot?.info?.remote ? snapshot?.info?.remoteFolder : snapshot?.info?.dir) || undefined;
  const remoteCwd = targetFolder;
  const matchingSpace = targetFolder
    ? spaces().find((s) => (s.machine ?? null) === targetMachine && normFolder(s.folder) === targetFolder)
    : null;
  const targetSpaceId = matchingSpace?.id ?? (targetMachine === (activeSpace?.machine ?? null) ? activeSpace?.id : undefined);
  const tabName = `${worker.name} · ${worker.track || worker.role}`;
  const baseArgv = Array.isArray(worker.command) && worker.command.length > 0 ? [...worker.command] : ["agy"];
  const chosenModel = opts.model || resolveModelForTrack(opts.scope || worker.track);
  const isAgy = baseArgv[0] === "agy" || String(baseArgv[0]).endsWith("/agy");
  const prompt = (taskPrompt ?? "").trim();
  const mode = opts.forceNew ? "new" : getRunMode();
  const allowHeadless = isAgy && prompt && (opts.scope === "discuss" || opts.scope === "deploy");

  // Helper to record dispatch history in LOGS
  const logDispatch = async (statusLabel, extraMsg = "") => {
    if (!snapshot || !prompt) return;
    await appendEvent(
      {
        kind: opts.logKind ?? (opts.scope === "discuss" ? "discuss" : opts.scope === "deploy" ? "deploy" : "task"),
        worker: worker.name,
        node: opts.node ?? null,
        task: opts.taskId ?? null,
        model: shortModelLabel(chosenModel),
        status: statusLabel,
        message: extraMsg || opts.summary || prompt.slice(0, 90),
        prompt,
      },
      snapshot
    );
  };

  // MODE 1: HEADLESS (-p) — runs silently in background with ZERO new terminal tabs!
  if (mode === "headless" && allowHeadless) {
    await logDispatch("running", `[HEADLESS] ${opts.summary || prompt.slice(0, 75)}`);
    notify({
      title: `Running silently: ${worker.name} (${shortModelLabel(chosenModel)})`,
      body: `No new tab opened (HEADLESS -p) · ${opts.taskId ?? ""}`,
      level: "info",
      timeout: 3200,
    });
    // Pass prompt via argv positional to avoid shell quoting hazards
    const safeCmd = 'export PATH="$HOME/.local/bin:$PATH"; agy --model "$1" -p "$2"';
    void (async () => {
      try {
        const res = await exec("bash", ["-c", safeCmd, "_", chosenModel, prompt], {
          on: targetMachine,
          cwd: remoteCwd,
          timeout: 300000,
        });
        await logDispatch(res.code === 0 ? "completed" : "failed", `[HEADLESS DONE] ${opts.summary || opts.taskId || ""}`);
        if (res.code === 0 && opts.scope === "deploy") {
          await clearAllWorkers(targetMachine, "Release selesai");
        }
        bumpRev();
        notify({
          title: res.code === 0 ? `${worker.name} selesai!` : `${worker.name} gagal (code ${res.code})`,
          body: (res.stdout || res.stderr || "Check NOTES/LOGS tab").trim().slice(0, 90),
          level: res.code === 0 ? "success" : "warning",
          timeout: 4500,
        });
      } catch (e) {
        await logDispatch("failed", `[HEADLESS ERROR] ${String(e?.message ?? e).slice(0, 80)}`);
      }
    })();
    return;
  }

  // MODE 2 (DEFAULT): REUSE EXISTING IDLE WORKER TAB — strictly within the SAME machine & SAME project folder!
  if (mode === "reuse" && prompt) {
    const reusable = findReusableAgent(worker, targetMachine, opts.scope || worker.track, targetFolder);
    if (reusable) {
      try {
        await hc(["send", reusable.address, prompt]);
        switchCenterView("terminal-view");
        run("agent.focus", { terminal: reusable.address });
        await logDispatch("dispatched", `[REUSED ${reusable.address}] ${opts.summary || prompt.slice(0, 70)}`);
        notify({
          title: `Reused ${worker.name} (${shortModelLabel(chosenModel)})`,
          body: `Sent to existing tab ${reusable.address} — zero new tab!`,
          level: "success",
          timeout: 2800,
        });
        return;
      } catch {
        // Fall through to spawn a new tab only if reusing failed
      }
    }
  }

  // Fallback: Open ONE tab for this worker (reused for all subsequent prompts)
  const argv = [...baseArgv];
  if (isAgy && chosenModel && !argv.includes("--model")) {
    argv.push("--model", chosenModel);
  }
  if (isAgy && prompt) {
    argv.push("-i", prompt);
  }

  run("tab.new", {
    name: tabName,
    ...(targetSpaceId ? { space: targetSpaceId } : {}),
    ...(targetFolder ? { folder: targetFolder } : {}),
    argv,
    ...(isAgy || !prompt ? {} : { task: prompt }),
    focus: true,
  });
  switchCenterView("terminal-view");
  await logDispatch("dispatched");
  notify({
    title: `Started ${worker.name} (${shortModelLabel(chosenModel)})`,
    body: prompt ? prompt.slice(0, 80) : `Opened reusable tab for ${worker.label || worker.role}`,
    level: "info",
    timeout: 3200,
  });
}

export async function recordConflict({ kind, target, workers, tasks, summary }, snapshot) {
  const existing = (snapshot.conflicts ?? []).filter((c) => !c.auto);
  const id = nextId(existing, "CF");
  const entry = {
    id,
    status: "open",
    kind: kind || "file_overlap",
    target: target || "unknown",
    workers: workers || [],
    tasks: tasks || [],
    summary: summary || "Collision detected between workers.",
    resolution: null,
    created_at: new Date().toISOString(),
  };
  await writeImdoJson("conflicts.json", { version: 1, conflicts: [entry, ...existing] }, snapshot.info);
  await appendEvent(
    {
      kind: "conflict",
      worker: (workers ?? []).join(" vs "),
      task: (tasks ?? []).join(", ") || target,
      status: "blocked",
      message: entry.summary,
    },
    snapshot
  );
  notify({
    title: `Conflict ${id}: ${workers.join(" vs ")}`,
    body: entry.summary,
    level: "warning",
    timeout: 5000,
  });
  return entry;
}

export async function resolveConflict(conflictId, resolution, snapshot) {
  const stored = (snapshot.conflicts ?? []).filter((c) => !c.auto);
  const next = stored.map((c) =>
    c.id === conflictId ? { ...c, status: resolution === "waiting" ? "waiting" : "resolved", resolution, updated_at: new Date().toISOString() } : c
  );
  await writeImdoJson("conflicts.json", { version: 1, conflicts: next }, snapshot.info);
  notify({
    title: resolution === "waiting" ? `Queued ${conflictId} (WAIT)` : `Resolved ${conflictId}`,
    body: resolution === "waiting" ? "Worker menunggu sampai lock selesai dilepas." : "Konflik ditandai selesai.",
    level: resolution === "waiting" ? "info" : "success",
    timeout: 2800,
  });
}

export async function discussConflict(conflict, snapshot, mergedWorkers) {
  const title = `Fix conflict ${conflict.id}: ${conflict.target}`;
  const body = `${conflict.summary}\nWorkers: ${(conflict.workers ?? []).join(", ")}\nTasks: ${(conflict.tasks ?? []).join(", ")}\nOpsi yang perlu didiskusikan: A) WAIT sampai pemegang lock selesai, B) SPLIT file/modul agar terisolasi, C) MERGE ke satu worker.`;
  const note = await addRawNote({ title, body, priority: "high" }, snapshot);
  await resolveConflict(conflict.id, "discussing", snapshot);
  await triggerDiscussForNote(note, snapshot, mergedWorkers);
}

export async function sendTaskToWorker(worker, task, snapshot, opts = {}) {
  const targetMachine = snapshot?.info?.machine ?? null;

  // Quota-full pre-flight gate: queue task cleanly for retry instead of burning/failing a session!
  if (!opts.ignoreQuota) {
    const qCheck = checkQuotaReady(targetMachine);
    if (!qCheck.ok) {
      enqueueRetry({
        taskId: task.id,
        title: task.title,
        track: task.track,
        worker: worker.name,
        machine: targetMachine ?? "local",
        resetTime: qCheck.resetTime,
        window: qCheck.window,
        reason: "quota_full",
      });
      await appendEvent(
        {
          kind: "task",
          worker: worker.name,
          task: task.id,
          status: "blocked",
          message: `Kuota ${qCheck.window} habis (${qCheck.pct}%) — ${task.id} masuk Retry Queue${qCheck.countdown ? `, reset ${qCheck.countdown}` : ""}`,
        },
        snapshot
      );
      notify({
        title: `Kuota penuh (${qCheck.window}: ${qCheck.pct}%)`,
        body: `${task.id} disimpan di Retry Queue${qCheck.countdown ? ` · reset dalam ${qCheck.countdown}` : ""}.`,
        level: "warning",
        timeout: 6000,
      });
      return false;
    }
  }

  // Pre-dispatch collision guard: refuse duplicate assignment or active running lock (blocked/interrupted/stale locks can be explicitly resumed!).
  const holder = (snapshot.workers ?? []).find(
    (w) => w.id !== worker.id && w.current_task === task.id && w.status !== "idle" && w.status !== "done"
  );
  const claimHolder = (snapshot.claims ?? []).find(
    (c) => c.status !== "released" && c.worker !== worker.name && c.task_id === task.id
  );
  const canForceUnlock = Boolean(opts.unlockIfBlocked || task.staleLock || task.status === "blocked" || task.status === "interrupted");
  const activeFreshLock = Boolean(task.locked && !canForceUnlock);
  if (holder || claimHolder || activeFreshLock) {
    const otherName = holder?.name ?? claimHolder?.worker ?? "another worker";
    await recordConflict(
      {
        kind: "duplicate_task",
        target: task.id,
        workers: [otherName, worker.name],
        tasks: [task.id],
        summary: `${worker.name} mencoba mengambil ${task.id}, tapi sedang dikunci/dikerjakan oleh ${otherName}. Tunggu atau diskusikan.`,
      },
      snapshot
    );
    const workers = (snapshot.workers ?? []).map((w) =>
      w.id === worker.id ? { ...w, status: "blocked", current_task: task.id, current_title: `Waiting on ${otherName}` } : w
    );
    await writeImdoJson("workers.json", { version: 1, workers }, snapshot.info);
    return false;
  }

  const isMissingTrackerFile = Boolean(task.synthetic && task.source === "tracker");
  const isRecovery = Boolean(task.staleLock || task.status === "interrupted" || task.status === "blocked" || task.unreleasedClaim);
  const recoveryClause = isMissingTrackerFile
    ? ` [SYNC TRACKER: File task ${task.id}-*.md tidak ditemukan, tetapi baris ${task.id} masih terbuka di Master Tracker (${task.path}). JANGAN langsung berhenti tanpa solusi: cek apakah cakupan ${task.id} sudah selesai/digantikan task lain (perbarui baris Master Tracker ke 🟢 COMPLETED atau ⚪ REMOVED), sudah dihapus user (perbarui ke ⚪ REMOVED), atau memang masih harus dikerjakan (buat/sinkronkan file task dulu). Hormati claim aktif worker lain!]`
    : isRecovery
      ? ` [RECOVERY/RESUME: Task sebelumnya belum selesai (${task.blockerReason || task.status}). Periksa git status/diff, selesaikan blocker/sisa perubahan, dan JANGAN tandai COMPLETED sebelum verifikasi lulus penuh!]`
      : "";
  const verifierClause = task.track === "C"
    ? ` [ATURAN TRACK C VERIFIER: Jika ada error, test gagal, atau tambahan perubahan yang perlu dikerjakan Track A atau Track B, DILARANG hanya menulis teks lalu berhenti! WAJIB langsung buat file task baru (A<next>-task-fix-<slug>.md atau B<next>-task-fix-<slug>.md) dengan '- **Source Verifier Task**: ${task.id}' & '- **Status**: 🟡 PENDING', daftarkan ke Master Tracker terkait, tandai ${task.id} sebagai ⛔ BLOCKED dengan '**Blocker**: Menunggu <newID>', dan lepas lock ${task.id}.lock agar Harness otomatis menugaskan task baru itu ke worker terkait!]`
    : task.sourceVerifierTask
      ? ` [FOLLOW-UP DARI VERIFIER ${task.sourceVerifierTask}: Setelah fix lulus penuh & task ini 🟢 COMPLETED, jika tidak ada follow-up terbuka lain untuk ${task.sourceVerifierTask}, kembalikan status ${task.sourceVerifierTask} dari ⛔ BLOCKED menjadi 🟡 PENDING (siap re-verify)!]`
      : "";
  const taskPathHint = task.path ? `Read ${task.path} and ` : "";
  const prompt = isMissingTrackerFile
    ? `Sync ghost tracker entry ${task.id} — Worker: ${worker.name} (${worker.label}).${recoveryClause}`
    : `/do ${task.id} — Worker: ${worker.name} (${worker.label}). ${taskPathHint}execute strictly within Track ${task.track} boundaries.${recoveryClause}${verifierClause} Sebelum edit file, klaim path di .imdo/claims.json; jika ada overlap dengan worker lain, BERHENTI, catat ke .imdo/conflicts.json, dan lapor ke user. HANYA tandai COMPLETED dan lepas lock/claim setelah seluruh kriteria & verifikasi benar-benar lulus.`;
  // Clear leftover lockfile before resuming a blocked/interrupted/stale task so the worker starts cleanly!
  if (task.locked && canForceUnlock && task.folder && task.id) {
    await unlockTaskLock(task, snapshot, { silent: true });
  }

  // Only mark worker as "working" for real tasks (never trap workers on ghost missing-file tracker entries!)
  if (!isMissingTrackerFile) {
    const workers = (snapshot.workers ?? []).map((w) =>
      w.id === worker.id
        ? { ...w, status: "working", current_task: task.id, current_title: task.title }
        : w
    );
    snapshot.workers = workers;
    await writeImdoJson("workers.json", { version: 1, workers }, snapshot.info);
    // If this worker is resuming their own blocked/interrupted claim, flip it back to "active" cleanly!
    const hasOwnBlockedClaim = (snapshot.claims ?? []).some(
      (c) => c && c.worker === worker.name && c.task_id === task.id && c.status !== "released" && c.status !== "active"
    );
    if (hasOwnBlockedClaim) {
      const nextClaims = (snapshot.claims ?? []).map((c) =>
        c && c.worker === worker.name && c.task_id === task.id && c.status !== "released"
          ? { ...c, status: "active", blocker_reason: null, updated_at: new Date().toISOString() }
          : c
      );
      snapshot.claims = nextClaims;
      await writeImdoJson("claims.json", { version: 1, claims: nextClaims }, snapshot.info);
    }
  }
  const events = [
    { at: new Date().toISOString(), worker: worker.name, node: `track_${task.track.toLowerCase()}`, task: task.id, status: "working", message: `Assigned ${task.id}: ${task.title}` },
    ...(snapshot.state?.events ?? []).slice(0, 29),
  ];
  await writeImdoJson("state.json", { ...snapshot.state, events }, snapshot.info);

  const origWorker = worker;
  if (worker.terminal) {
    const wantDir = normFolder(snapshot?.info?.remote ? snapshot?.info?.remoteFolder : snapshot?.info?.dir);
    const liveA = agents().find((a) => a.address === worker.terminal);
    const liveDir = agentCwd(liveA);
    const sameFolder = !wantDir || (liveDir && liveDir === wantDir);
    if (sameFolder) {
      try {
        await hc(["send", origWorker.terminal, prompt]);
        focusWorkerTerminal(origWorker);
        notify({ title: `Sent ${task.id} to ${origWorker.name}`, body: task.title, level: "success", timeout: 2500 });
        return true;
      } catch {
        // fall through to spawn new session
      }
    }
  }
  await spawnWorkerSession(worker, prompt, snapshot, {
    scope: task.track,
    logKind: "task",
    node: `track_${task.track.toLowerCase()}`,
    taskId: task.id,
    summary: `Assigned ${task.id}: ${task.title}`,
  });
  return true;
}

export async function dismissTrackerTask(task, snapshot) {
  if (!task?.folder || !task?.id) return false;
  const tid = String(task.id).toUpperCase();
  const targetMachine = snapshot?.info?.remote ? snapshot.info.machine : null;
  const pyScript = `
import glob, os, re, sys
folder, tid = sys.argv[1], sys.argv[2].upper()
updated = 0
pat = re.compile(r'^\\s*\\|\\s*[*\\x60\\[\\(\\s]*' + re.escape(tid) + r'\\b', re.IGNORECASE)
for path in glob.glob(os.path.join(folder, "tasks", "00-master-tracker-*.md")):
    with open(path, "r", encoding="utf-8") as f:
        lines = f.readlines()
    changed = False
    for i, line in enumerate(lines):
        if not pat.match(line):
            continue
        if not re.search(r'(PENDING|IN[_\\s-]*PROGRESS|BLOCKED|TERTAHAN|INTERRUPTED|🟡|⏳|🔵|⛔|⚠️)', line, re.IGNORECASE):
            continue
        parts = line.rstrip("\\n").split("|")
        # Update the last non-empty status cell inside the markdown table row
        for idx in range(len(parts) - 1, -1, -1):
            cell = parts[idx].strip()
            if cell and re.search(r'(PENDING|IN[_\\s-]*PROGRESS|BLOCKED|TERTAHAN|INTERRUPTED|🟡|⏳|🔵|⛔|⚠️)', cell, re.IGNORECASE):
                parts[idx] = " \\x60⚪ REMOVED\\x60 "
                lines[i] = "|".join(parts) + "\\n"
                changed = True
                updated += 1
                break
    if changed:
        with open(path, "w", encoding="utf-8") as f:
            f.writelines(lines)
print(f"UPDATED={updated}")
`;
  try {
    const res = await exec("python3", ["-c", pyScript, task.folder, tid], {
      on: targetMachine,
      timeout: 12000,
    });
    const out = String(res.stdout ?? "");
    const m = out.match(/UPDATED=(\d+)/);
    const n = m ? parseInt(m[1], 10) : 0;
    if (n > 0) {
      await appendEvent(
        {
          kind: "task",
          worker: "User",
          task: tid,
          status: "completed",
          message: `Closed orphan tracker entry ${tid} as REMOVED (${n} row)`,
        },
        snapshot
      );
      bumpRev();
      notify({ title: `${tid} ditutup (REMOVED)`, body: "Baris Master Tracker sudah diperbarui — tidak akan muncul lagi.", level: "success", timeout: 3000 });
      return true;
    }
    notify({ title: `Tidak ada baris terbuka untuk ${tid}`, body: "Coba klik Refresh atau cek Master Tracker.", level: "info", timeout: 3000 });
    return false;
  } catch (e) {
    notify({ title: `Gagal menutup ${tid}`, body: String(e?.message ?? e).slice(0, 100), level: "error", timeout: 4000 });
    return false;
  }
}

export async function unlockTaskLock(task, snapshot, { silent = false } = {}) {
  if (!task?.folder || !task?.id) return false;
  const tid = String(task.id).toUpperCase();
  const lockPath = `${task.folder.replace(/\/$/, "")}/tasks/.locks/${tid}.lock`;
  const targetMachine = snapshot?.info?.remote ? snapshot.info.machine : null;
  try {
    await exec("rm", ["-f", lockPath], { on: targetMachine, timeout: 8000 });
    task.locked = false;
    task.staleLock = false;
    if (!silent) {
      bumpRev();
      notify({ title: `Lock ${tid} dilepas`, body: `${tid}.lock dihapus — task siap di-RESUME.`, level: "success", timeout: 2600 });
    }
    return true;
  } catch (e) {
    if (!silent) {
      notify({ title: `Gagal unlock ${tid}`, body: String(e?.message ?? e).slice(0, 90), level: "error", timeout: 3500 });
    }
    return false;
  }
}

export async function releaseWorkerTask(workerIdOrName, snapshot, taskId = null) {
  const target = String(workerIdOrName ?? "").trim().toLowerCase();
  if (!target) return false;
  let releasedName = "";
  let releasedTask = taskId ? String(taskId).toUpperCase() : "";
  const now = new Date().toISOString();
  const workers = (snapshot.workers ?? []).map((w) => {
    if (String(w.id ?? "").toLowerCase() === target || String(w.name ?? "").toLowerCase() === target) {
      releasedName = w.name;
      if (!releasedTask) releasedTask = w.current_task || "";
      return { ...w, status: "idle", current_task: null, current_title: null, updated_at: now };
    }
    return w;
  });
  if (!releasedName) return false;
  snapshot.workers = workers;
  await writeImdoJson("workers.json", { version: 1, workers }, snapshot.info);

  // Also release any matching blocked/interrupted/stale claim owned by this worker for this task!
  if (releasedTask) {
    const hasMatchClaim = (snapshot.claims ?? []).some(
      (c) => c && String(c.worker ?? "").toLowerCase() === releasedName.toLowerCase() && String(c.task_id ?? "").toUpperCase() === releasedTask.toUpperCase() && c.status !== "released"
    );
    if (hasMatchClaim) {
      const nextClaims = (snapshot.claims ?? []).map((c) =>
        c && String(c.worker ?? "").toLowerCase() === releasedName.toLowerCase() && String(c.task_id ?? "").toUpperCase() === releasedTask.toUpperCase() && c.status !== "released"
          ? { ...c, status: "released", released_at: now, updated_at: now }
          : c
      );
      snapshot.claims = nextClaims;
      await writeImdoJson("claims.json", { version: 1, claims: nextClaims }, snapshot.info);
    }
  }

  await appendEvent(
    {
      kind: "task",
      worker: "User",
      task: releasedTask || null,
      status: "completed",
      message: `Released stale worker/claim: ${releasedName}${releasedTask ? ` (${releasedTask})` : ""}`,
    },
    snapshot
  );
  notify({
    title: `${releasedName} dilepas ke IDLE`,
    body: releasedTask ? `Assignment & claim ${releasedTask} dibersihkan.` : "Status worker direset ke idle.",
    level: "success",
    timeout: 2600,
  });
  return true;
}

export async function autoDispatchTasks(snapshot, mergedWorkers) {
  const targetMachine = snapshot?.info?.machine ?? null;
  const qCheck = checkQuotaReady(targetMachine);
  const awaitingUser = (snapshot.discussions ?? []).filter((d) => (d.questions ?? []).some((q) => !q.selected));
  const rawNotes = (snapshot.notes ?? []).filter((n) => n.status === "raw");

  if (snapshot?.scanOffline) {
    notify({ title: "Auto-assign dilewati", body: "Koneksi ke project terputus — tidak auto-assign dari cache offline.", level: "warning", timeout: 4500 });
    return 0;
  }

  // Auto-assign runs ready pending tasks AND directly retries/resumes resumable BLOCKED / INTERRUPTED / STALE tasks!
  // (Still skips items waiting for user answers in /discuss and synthetic tracker/worker ghosts.)
  const isResumableBlocked = (t) =>
    !t.synthetic && (t.status === "blocked" || t.status === "interrupted" || Boolean(t.staleLock));
  const blockedAll = (snapshot.tasks ?? []).filter(isResumableBlocked);
  const abOpenTasks = (snapshot.tasks ?? []).filter((x) => (x.track === "A" || x.track === "B") && x.status !== "completed" && x.status !== "removed");
  const cWaiting = (snapshot.tasks ?? []).filter((t) => t.track === "C" && t.status !== "completed" && t.status !== "removed" && !t.synthetic);

  const resumableBlocked = blockedAll.filter((t) => {
    // Prioritize Track A/B blockers before Track C verification!
    if (t.track === "C" && abOpenTasks.length > 0) return false;
    return true;
  });
  const pendingReady = (snapshot.tasks ?? []).filter((t) => {
    if (t.status !== "pending" || (t.locked && !t.staleLock) || t.synthetic || isResumableBlocked(t)) return false;
    // Skip Track C until all Track A & B tasks of the same run are completed!
    if (t.track === "C" && abOpenTasks.length > 0) return false;
    return true;
  });
  const queue = [...resumableBlocked, ...pendingReady];

  if (queue.length === 0) {
    const waitingMsg =
      cWaiting.length > 0 && abOpenTasks.length > 0
        ? `Track C menunggu Track A/B selesai: ${abOpenTasks.slice(0, 4).map((x) => `${x.id}${x.staleWorker ? ` (${x.staleWorker})` : ""}`).join(", ")}.`
        : awaitingUser.length > 0
          ? `${awaitingUser.length} diskusi masih menunggu pilihanmu di tab NOTES (tidak di-auto-assign).`
          : rawNotes.length > 0
            ? `${rawNotes.length} catatan mentah perlu /discuss dulu sebelum jadi task.`
            : "Tidak ada task pending/blocked siap jalan.";
    notify({ title: "Auto-assign dilewati", body: waitingMsg, level: abOpenTasks.length > 0 ? "warning" : "info", timeout: 4800 });
    return 0;
  }

  if (!qCheck.ok) {
    for (const tk of queue.slice(0, 4)) {
      enqueueRetry({
        taskId: tk.id,
        title: tk.title,
        track: tk.track,
        worker: tk.claimWorker || tk.staleWorker || null,
        machine: targetMachine ?? "local",
        resetTime: qCheck.resetTime,
        window: qCheck.window,
        reason: "quota_full",
      });
    }
    notify({
      title: `Kuota penuh (${qCheck.window}: ${qCheck.pct}%)`,
      body: `${Math.min(queue.length, 4)} task masuk Retry Queue${qCheck.countdown ? ` · reset ${qCheck.countdown}` : ""}.`,
      level: "warning",
      timeout: 6000,
    });
    return 0;
  }

  let dispatched = 0;
  let resumedCount = 0;
  const used = new Set();
  for (const task of queue) {
    const isBlockedResume = isResumableBlocked(task);
    const ownerName = task.claimWorker || task.staleWorker || null;
    // For blocked/interrupted tasks, ALWAYS route back to the existing owner first (even if worker status is "blocked", as long as not live working!).
    let candidate = null;
    if (isBlockedResume && ownerName) {
      candidate = mergedWorkers.find(
        (w) =>
          !w.unmanaged &&
          !used.has(w.id) &&
          w.status !== "working" &&
          w.status !== "in_progress" &&
          w.name.toLowerCase() === String(ownerName).toLowerCase()
      ) ?? null;
    }
    if (!candidate && isBlockedResume) {
      candidate = mergedWorkers.find(
        (w) =>
          !w.unmanaged &&
          !used.has(w.id) &&
          w.status !== "working" &&
          w.status !== "in_progress" &&
          w.current_task === task.id
      ) ?? null;
    }
    if (!candidate && (!isBlockedResume || !ownerName)) {
      candidate = mergedWorkers.find(
        (w) =>
          !w.unmanaged &&
          !used.has(w.id) &&
          w.status !== "working" &&
          w.status !== "in_progress" &&
          w.status !== "blocked" &&
          (w.track === task.track || (task.track === "C" && w.role === "verifier"))
      ) ?? null;
    }
    if (!candidate) continue;
    used.add(candidate.id);
    const ok = await sendTaskToWorker(candidate, task, snapshot, { unlockIfBlocked: isBlockedResume });
    if (ok) {
      dispatched += 1;
      if (isBlockedResume) resumedCount += 1;
    }
  }
  if (dispatched === 0) {
    notify({ title: "No available worker to dispatch/resume", body: "Tunggu worker aktif selesai atau lepas claim yang macet.", level: "warning", timeout: 3600 });
  } else if (resumedCount > 0) {
    const newCount = dispatched - resumedCount;
    notify({
      title: `${dispatched} task jalan (${resumedCount} di-resume)`,
      body: newCount > 0 ? `${resumedCount} task blocked/stale dilanjutkan + ${newCount} task pending baru.` : `${resumedCount} task blocked/stale otomatis dilanjutkan ke pemiliknya.`,
      level: "success",
      timeout: 3800,
    });
  } else if (awaitingUser.length > 0) {
    notify({
      title: `${dispatched} task jalan (diskusi dilewati)`,
      body: `${awaitingUser.length} diskusi menunggu jawabanmu di tab NOTES.`,
      level: "info",
      timeout: 3600,
    });
  }
  return dispatched;
}

export async function retryQueuedTasks(snapshot, mergedWorkers) {
  const mk = snapshot?.info?.machine ?? "local";
  const queue = getRetryQueue().filter((x) => (x.machine ?? "local") === mk);
  if (queue.length === 0) return 0;
  const qCheck = checkQuotaReady(snapshot?.info?.machine ?? null);
  if (!qCheck.ok) {
    notify({
      title: `Kuota masih habis (${qCheck.pct}%)`,
      body: `Reset dalam ${qCheck.countdown || "beberapa saat lagi"}.`,
      level: "warning",
      timeout: 4000,
    });
    return 0;
  }
  let ran = 0;
  for (const item of queue) {
    const task = (snapshot.tasks ?? []).find((t) => t.id === item.taskId);
    if (!task) {
      removeRetry(item.taskId, mk);
      continue;
    }
    const worker =
      mergedWorkers.find((w) => !w.unmanaged && w.name === item.worker && w.status !== "working") ??
      mergedWorkers.find((w) => !w.unmanaged && w.track === task.track && w.status !== "working");
    if (!worker) continue;
    const ok = await sendTaskToWorker(worker, task, snapshot);
    if (ok) {
      removeRetry(item.taskId, mk);
      ran += 1;
    }
  }
  return ran;
}

export async function addRawNote({ title, body, priority = "med", attachments = [] }, snapshot) {
  const notes = snapshot.notes ?? [];
  const id = nextId(notes, "N");
  const now = new Date().toISOString();
  const cleanAtts = Array.isArray(attachments) ? attachments : [];
  const next = {
    id,
    title: title.trim() || body.trim().slice(0, 60) || (cleanAtts[0]?.name ? `Gambar: ${cleanAtts[0].name}` : "Note"),
    body: body.trim() || title.trim(),
    priority,
    tags: [],
    status: "raw",
    attachments: cleanAtts,
    discussion_id: null,
    topic_slug: null,
    created_at: now,
    updated_at: now,
  };
  await writeImdoJson("notes.json", { version: 1, notes: [next, ...notes] }, snapshot.info);
  await appendEvent(
    {
      kind: "note",
      worker: "User",
      task: id,
      status: "raw",
      message: `Saved note ${id}: ${next.title}${cleanAtts.length > 0 ? ` (${cleanAtts.length} img)` : ""}`,
      prompt: next.body,
    },
    snapshot
  );
  notify({ title: `Note ${id} saved`, body: next.title, level: "success", timeout: 2200 });
  return next;
}

export async function updateNote(noteId, { title, body, priority = "med", attachments = null }, snapshot) {
  const now = new Date().toISOString();
  const nextTitle = title.trim() || body.trim().slice(0, 60);
  const nextBody = body.trim() || title.trim();
  const notes = (snapshot.notes ?? []).map((n) =>
    n.id === noteId
      ? {
          ...n,
          title: nextTitle || n.title,
          body: nextBody,
          priority,
          attachments: attachments !== null ? attachments : (n.attachments ?? []),
          updated_at: now,
        }
      : n
  );
  snapshot.notes = notes;
  await writeImdoJson("notes.json", { version: 1, notes }, snapshot.info);
  await appendEvent(
    {
      kind: "note",
      worker: "User",
      task: noteId,
      status: "ok",
      message: `Edited note ${noteId}: ${nextTitle}`,
      prompt: nextBody,
    },
    snapshot
  );
  notify({ title: `Note ${noteId} updated`, body: nextTitle, level: "success", timeout: 2200 });
}

export async function deleteNote(noteId, snapshot) {
  const target = (snapshot.notes ?? []).find((n) => n.id === noteId);
  const notes = (snapshot.notes ?? []).filter((n) => n.id !== noteId);
  await writeImdoJson("notes.json", { version: 1, notes }, snapshot.info);
  if (target?.attachments?.length) {
    await cleanupAttachmentFiles(target.attachments, snapshot);
  }
}

export async function resetNoteToRaw(noteId, snapshot, { removeDiscussion = true } = {}) {
  const now = new Date().toISOString();
  const targetNote = (snapshot.notes ?? []).find((n) => n.id === noteId) ?? null;
  const linkedDiscId = targetNote?.discussion_id ?? null;

  const notes = (snapshot.notes ?? []).map((n) =>
    n.id === noteId
      ? { ...n, status: "raw", discussion_id: null, topic_slug: null, updated_at: now }
      : n
  );
  snapshot.notes = notes;
  const writes = [writeImdoJson("notes.json", { version: 1, notes }, snapshot.info)];

  let removedCount = 0;
  if (removeDiscussion) {
    const curDiscs = Array.isArray(snapshot.discussions) ? snapshot.discussions : [];
    const removedIds = [];
    const nextDiscs = curDiscs.filter((d) => {
      const hit = d && (d.id === linkedDiscId || d.note_id === noteId || d.id === noteId);
      if (hit) {
        removedIds.push(d.id);
        return false;
      }
      return true;
    });
    removedCount = removedIds.length;
    if (removedCount > 0) {
      for (const rid of removedIds) {
        clearPendingOptionsFor(snapshot?.info?.machine ?? null, rid);
      }
      snapshot.discussions = nextDiscs;
      writes.push(writeImdoJson("discussions.json", { version: 1, discussions: nextDiscs }, snapshot.info));
    }
  }

  await Promise.all(writes);
  setShared(SELECTED_DISC_KEY, noteId);
  await appendEvent(
    {
      kind: "note",
      worker: "User",
      task: noteId,
      status: "raw",
      message: `Rolled back ${noteId} to RAW${removedCount > 0 ? ` (cleared ${removedCount} discussion)` : ""}`,
    },
    snapshot
  );
  notify({
    title: `${noteId} di-rollback ke RAW`,
    body: removedCount > 0
      ? "Diskusi lama dihapus, teks & gambar tetap aman — siap diedit & /discuss ulang."
      : "Siap diedit & dikirim ulang ke /discuss.",
    level: "success",
    timeout: 3200,
  });
}

export async function selectDiscussionOption(discId, questionId, optionKey, snapshot) {
  // Store immediately in shared state so NO background poll can ever erase your click!
  setPendingOption(snapshot?.info?.machine ?? null, discId, questionId, optionKey);

  const discussions = (snapshot.discussions ?? []).map((d) => {
    if (d.id !== discId) return d;
    const questions = (d.questions ?? []).map((q) =>
      q.id === questionId ? { ...q, selected: optionKey } : q
    );
    const allChosen = questions.length > 0 && questions.every((q) => Boolean(q.selected));
    return {
      ...d,
      questions,
      status: d.status === "planned" ? "planned" : allChosen ? "decided" : "awaiting_user",
      updated_at: new Date().toISOString(),
    };
  });
  snapshot.discussions = discussions;
  await writeImdoJson("discussions.json", { version: 1, discussions }, snapshot.info);

  const updatedDisc = discussions.find((d) => d.id === discId);
  if (updatedDisc?.status === "decided") {
    const targetNoteId = updatedDisc.note_id || updatedDisc.id;
    const notes = (snapshot.notes ?? []).map((n) =>
      n.id === targetNoteId ? { ...n, status: "decided", discussion_id: updatedDisc.id, updated_at: new Date().toISOString() } : n
    );
    snapshot.notes = notes;
    await writeImdoJson("notes.json", { version: 1, notes }, snapshot.info);
    await appendEvent(
      {
        kind: "discuss",
        worker: "You",
        node: "options",
        task: discId,
        status: "completed",
        message: `Locked all choices for ${discId}: ${updatedDisc.topic}`,
        prompt: (updatedDisc.questions ?? []).map((q) => `${q.id}=${q.selected}`).join(", "),
      },
      snapshot
    );
    notify({ title: `${discId} decided!`, body: "Semua opsi dipilih — siap /improvements.", level: "success", timeout: 2600 });
  }
}

export async function pickAllRecommended(discId, snapshot) {
  const discussions = (snapshot.discussions ?? []).map((d) => {
    if (d.id !== discId) return d;
    const questions = (d.questions ?? []).map((q) => {
      const rec = (q.options ?? []).find((o) => o.recommended) ?? (q.options ?? [])[0];
      if (rec) setPendingOption(snapshot?.info?.machine ?? null, discId, q.id, rec.key);
      return rec ? { ...q, selected: rec.key } : q;
    });
    return { ...d, questions, status: "decided", updated_at: new Date().toISOString() };
  });
  snapshot.discussions = discussions;
  await writeImdoJson("discussions.json", { version: 1, discussions }, snapshot.info);
  const updatedDisc = discussions.find((d) => d.id === discId);
  if (updatedDisc) {
    const targetNoteId = updatedDisc.note_id || updatedDisc.id;
    const notes = (snapshot.notes ?? []).map((n) =>
      n.id === targetNoteId ? { ...n, status: "decided", discussion_id: updatedDisc.id, updated_at: new Date().toISOString() } : n
    );
    snapshot.notes = notes;
    await writeImdoJson("notes.json", { version: 1, notes }, snapshot.info);
    notify({ title: `Applied recommended for ${discId}`, body: "Siap klik GENERATE /IMPROVEMENTS.", level: "success", timeout: 2600 });
  }
}

function pickIdleWorker(mergedWorkers, predicate, fallback) {
  const pool = mergedWorkers.filter((w) => !w.unmanaged && predicate(w));
  // Prefer an idle worker that ALREADY has a live reusable tab (zero extra RAM / tab clutter!)
  return (
    pool.find((w) => (w.status === "idle" || w.status === "done") && Boolean(w.terminal)) ??
    pool.find((w) => w.status === "idle") ??
    pool.find((w) => w.status !== "working" && w.status !== "blocked") ??
    pool[0] ??
    fallback
  );
}

export async function triggerDiscussForNote(note, snapshot, mergedWorkers) {
  const analyst = pickIdleWorker(mergedWorkers, (w) => w.role === "analyst", { name: "Dhisa", role: "analyst", track: "discuss", label: "Lead Analyst", command: ["agy"] });
  const notes = (snapshot.notes ?? []).map((n) =>
    n.id === note.id ? { ...n, status: "discussing", updated_at: new Date().toISOString() } : n
  );
  await writeImdoJson("notes.json", { version: 1, notes }, snapshot.info);
  const atts = Array.isArray(note.attachments) ? note.attachments.filter((a) => a && a.path) : [];
  const attClause = atts.length > 0
    ? ` Lampiran gambar (WAJIB baca/lihat file gambar ini sebelum analisis): ${atts.map((a) => a.path).join(", ")}.`
    : "";
  const prompt = `/discuss ${note.id} — "${note.title}". Catatan mentah user: ${note.body}.${attClause} Simpan ke .imdo/discussions.json (format canonical: { "version": 1, "discussions": [{ "id": "${note.id}", "note_id": "${note.id}", "topic": "...", "status": "awaiting_user", "summary": "...", "questions": [{ "id": "${note.id}-Q1", "title": "...", "prompt": "...", "context": "...", "technical_note": "...", "options": [{ "key": "A", "label": "...", "description": "...", "pros": "...", "cons": "...", "recommended": true }], "selected": null }] }] }). WAJIB pakai bahasa Indonesia sederhana yang to the point dan mudah dipahami user, TANPA jargon teknis/nama file/nama variabel di judul, pertanyaan, konteks, maupun deskripsi opsi — tapi JANGAN hilangkan detail penting (perilaku, angka, batasan, kelebihan/kekurangan). Taruh detail teknis/nama file hanya di field technical_note.`;
  await spawnWorkerSession(analyst, prompt, snapshot, {
    scope: "discuss",
    logKind: "discuss",
    node: "discuss",
    taskId: note.id,
    summary: `Discuss ${note.id}: ${note.title}`,
  });
}

export async function triggerImprovementsForDiscussion(disc, snapshot, mergedWorkers) {
  const analyst = pickIdleWorker(mergedWorkers, (w) => w.role === "analyst", { name: "Dhisa", role: "analyst", track: "discuss", label: "Lead Analyst", command: ["agy"] });
  const summaryChoices = (disc.questions ?? [])
    .map((q) => {
      const selKey = q.selected || (q.options ?? []).find((o) => o.recommended)?.key || "A";
      const selOpt = (q.options ?? []).find((o) => o.key === selKey);
      return `${q.id}=${selKey}${selOpt ? ` (${selOpt.label})` : ""}`;
    })
    .join("; ");
  const prompt = `/improvements ${disc.id} — Topic: "${disc.topic}". Pilihan final user dari UI: ${summaryChoices}. Baca .imdo/discussions.json dan generate PRD + Master Tracker + Sub-Tasks Track A/B/C sesuai seluruh pilihan user. Setelah selesai, ubah status ${disc.id} menjadi "planned" di .imdo/discussions.json dan .imdo/notes.json.`;
  setShared(SELECTED_DISC_KEY, disc.id);
  clearPendingOptionsFor(snapshot?.info?.machine ?? null, disc.id);

  // Immediately mark note & discussion as "planned" so the KIRIM /IMPROVEMENTS button disappears cleanly!
  const targetNoteId = disc.note_id || disc.id;
  const nextDiscs = (snapshot.discussions ?? []).map((d) =>
    d.id === disc.id ? { ...d, status: "planned", updated_at: new Date().toISOString() } : d
  );
  const nextNotes = (snapshot.notes ?? []).map((n) =>
    n.id === targetNoteId || n.discussion_id === disc.id
      ? { ...n, status: "planned", discussion_id: disc.id, updated_at: new Date().toISOString() }
      : n
  );
  snapshot.discussions = nextDiscs;
  snapshot.notes = nextNotes;
  await Promise.all([
    writeImdoJson("discussions.json", { version: 1, discussions: nextDiscs }, snapshot.info),
    writeImdoJson("notes.json", { version: 1, notes: nextNotes }, snapshot.info),
  ]);

  await spawnWorkerSession(analyst, prompt, snapshot, {
    scope: "discuss",
    logKind: "discuss",
    node: "planner",
    taskId: disc.id,
    summary: `Sent ${disc.id} decisions to /improvements: ${disc.topic}`,
  });
}

export async function triggerDeploy(mode, snapshot, mergedWorkers, envOverride = null, opts = {}) {
  const deployer = pickIdleWorker(mergedWorkers, (w) => w.role === "deployer", { name: "Sora", role: "deployer", track: "deploy", label: "Release Deployer", command: ["agy"] });
  const envCfg = resolveDeployEnvs(snapshot);
  const targetEnv = envOverride ?? envCfg.selectedEnv ?? "none";
  const clearNotes = opts.clearNotes !== false;
  const releaseCmd = mode === "major" ? "/release-publish-mayor" : mode === "minor" ? "/release-publish" : "/release";
  const clearClause = clearNotes
    ? " Setelah rilis/deploy selesai, bersihkan notes sebelumnya yang sudah selesai/planned di .imdo/notes.json beserta diskusi planned terkait dan file lampiran di .imdo/attachments/ (pertahankan hanya note raw/discussing baru yang belum masuk rilis ini)."
    : "";
  const deployStep =
    targetEnv === "dev"
      ? `Setelah rilis siap, jalankan deploy ke DEV menggunakan ${envCfg.devCmd}.`
      : targetEnv === "prod"
        ? `Setelah rilis siap & terverifikasi, jalankan deploy ke PROD menggunakan ${envCfg.prodCmd}.`
        : "Tidak perlu deploy ke server (hanya rilis/changelog/versi).";
  const versionPolicy =
    targetEnv === "dev" && mode === "prepare"
      ? "Karena target DEV tanpa bump, JANGAN naikkan tag versi PROD resmi."
      : targetEnv === "dev" && (mode === "minor" || mode === "major")
        ? "Karena target DEV dengan bump, gunakan prerelease/suffix `-dev` (contoh `v2.4-dev`) atau koordinasikan agar tidak bentrok dengan tag rilis PROD."
        : "Gunakan tag versi resmi (`vX.Y` / `vX.Y.Z`) untuk rilis PROD.";

  const unfinished = (snapshot?.tasks ?? []).filter((t) => t.status !== "completed" && t.status !== "removed");
  const unreleasedClaims = snapshot?.unreleasedClaims ?? [];
  const guardNote = snapshot?.scanOffline
    ? " PERINGATAN: Status task sedang offline/stale — WAJIB scan ulang seluruh folder docs/improvements/*_improvements/, .locks/, dan .imdo/claims.json sebelum rilis!"
    : unfinished.length > 0 || unreleasedClaims.length > 0
      ? ` PERINGATAN: Masih ada ${unfinished.length} task belum selesai dan ${unreleasedClaims.length} claim aktif — DILARANG menghapus/merilis topik yang belum 100% COMPLETED dan terverifikasi!`
      : "";
  const label = targetEnv === "none" ? mode.toUpperCase() : `${targetEnv.toUpperCase()}·${mode.toUpperCase()}`;
  const prompt = `${releaseCmd} [TARGET: ${targetEnv.toUpperCase()}] — Worker: ${deployer.name} (Deployer). ${versionPolicy} ${deployStep}${guardNote}${clearClause} Lakukan pre-flight check lintas SEMUA folder docs/improvements/*_improvements/, tulis CHANGELOG.md dengan bahasa umum non-teknis (DILARANG mencantumkan path/nama file, fungsi, atau ID task), HANYA hapus PRD/tracker/sub-task dari topik yang 100% COMPLETED tanpa lock/claim tersisa (WAJIB PERTAHANKAN semua task PENDING/IN PROGRESS/BLOCKED/INTERRUPTED aktif), lalu sinkronkan versi & releases ke .imdo/state.json.`;

  await spawnWorkerSession(deployer, prompt, snapshot, {
    scope: "deploy",
    logKind: "deploy",
    node: "deployer",
    taskId: label,
    summary: `Deployer ran ${releaseCmd} (${targetEnv.toUpperCase()})`,
  });
}

export async function addWorker(workerSpec, snapshot) {
  const workers = snapshot.workers ?? [];
  const track = workerSpec.track ?? "A";
  const roleColors = { A: "#22d3ee", B: "#facc15", C: "#fb7185", discuss: "#a78bfa", deploy: "#a3e635" };
  const roleLabels = { A: "Frontend Architect", B: "Backend Engineer", C: "Lead Verifier", discuss: "Lead Analyst", deploy: "Release Deployer" };
  const roleNames = { A: "worker", B: "worker", C: "verifier", discuss: "analyst", deploy: "deployer" };
  const next = {
    id: `w-${Date.now().toString(36)}`,
    name: workerSpec.name.trim(),
    role: roleNames[track] ?? "worker",
    track,
    label: workerSpec.label?.trim() || roleLabels[track] || "Worker",
    command: ["agy"],
    status: "idle",
    current_task: null,
    current_title: null,
    terminal: null,
    color: roleColors[track] ?? "#a78bfa",
  };
  await writeImdoJson("workers.json", { version: 1, workers: [...workers, next] }, snapshot.info);
  notify({ title: `Worker ${next.name} added`, body: `${next.label} (Track ${track})`, level: "success", timeout: 2200 });
  return next;
}

export async function updateWorker(workerId, workerSpec, snapshot) {
  const roleColors = { A: "#22d3ee", B: "#facc15", C: "#fb7185", discuss: "#a78bfa", deploy: "#a3e635" };
  const roleLabels = { A: "Frontend Architect", B: "Backend Engineer", C: "Lead Verifier", discuss: "Lead Analyst", deploy: "Release Deployer" };
  const roleNames = { A: "worker", B: "worker", C: "verifier", discuss: "analyst", deploy: "deployer" };
  const track = workerSpec.track ?? "A";
  const workers = (snapshot.workers ?? []).map((w) =>
    w.id === workerId
      ? {
          ...w,
          name: workerSpec.name.trim() || w.name,
          track,
          role: roleNames[track] ?? w.role,
          label: workerSpec.label?.trim() || roleLabels[track] || w.label,
          color: roleColors[track] ?? w.color,
        }
      : w
  );
  await writeImdoJson("workers.json", { version: 1, workers }, snapshot.info);
  notify({ title: `Worker updated: ${workerSpec.name}`, body: `${workerSpec.label || roleLabels[track]} (Track ${track})`, level: "success", timeout: 2200 });
}

export async function removeWorker(workerId, snapshot) {
  const workers = (snapshot.workers ?? []).filter((w) => w.id !== workerId);
  await writeImdoJson("workers.json", { version: 1, workers }, snapshot.info);
  notify({ title: "Worker removed", body: "Roster diperbarui.", level: "info", timeout: 2000 });
}
