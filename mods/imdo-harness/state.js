import { readTextFile, writeTextFile, exec, notify, spaces, focused, agents, panes, terminals, appHome, home, shared, setShared, checking } from "herdr";

export const REV_KEY = "imdo.rev";
export const SELECTED_NODE_KEY = "imdo.selectedNode";
export const SELECTED_DISC_KEY = "imdo.selectedDiscussion";
export const ACTIVE_VIEW_KEY = "imdo.activeView";
export const CUSTOM_DIR_KEY = "imdo.customDir";
export const PENDING_OPTS_KEY = "imdo.pendingOptions";

// Tracks recent local writes so a background 8s remote poll NEVER overwrites fresh user clicks with stale remote data!
const lastLocalWriteAt = new Map();
const remoteWriteChain = new Map();

function pendingKey(machine, discId, qId) {
  return `${machine ?? "local"}|${discId}|${qId}`;
}

export function setPendingOption(machine, discId, qId, optionKey) {
  const cur = shared(PENDING_OPTS_KEY);
  const map = cur && typeof cur === "object" && !Array.isArray(cur) ? { ...cur } : {};
  map[pendingKey(machine, discId, qId)] = { selected: optionKey, at: Date.now() };
  setShared(PENDING_OPTS_KEY, map);
}

export function clearPendingOptionsFor(machine, discId) {
  const cur = shared(PENDING_OPTS_KEY);
  if (!cur || typeof cur !== "object") return;
  const prefix = `${machine ?? "local"}|${discId}|`;
  const next = {};
  let changed = false;
  for (const [k, v] of Object.entries(cur)) {
    if (k.startsWith(prefix)) changed = true;
    else next[k] = v;
  }
  if (changed) setShared(PENDING_OPTS_KEY, next);
}

function applyPendingOptions(machine, discussions) {
  const cur = shared(PENDING_OPTS_KEY);
  if (!cur || typeof cur !== "object" || !Array.isArray(discussions)) return discussions;
  const mk = machine ?? "local";
  const now = Date.now();
  const nextDiscs = discussions.map((d) => {
    if (!Array.isArray(d.questions)) return d;
    let touched = false;
    const questions = d.questions.map((q) => {
      const p = cur[`${mk}|${d.id}|${q.id}`];
      if (!p || now - (p.at ?? 0) > 120000) return q;
      if (q.selected === p.selected) return q;
      touched = true;
      return { ...q, selected: p.selected };
    });
    if (!touched) return d;
    const allChosen = questions.length > 0 && questions.every((q) => Boolean(q.selected));
    return {
      ...d,
      questions,
      status: d.status === "planned" ? "planned" : allChosen ? "decided" : "awaiting_user",
    };
  });
  return nextDiscs;
}

export function bumpRev() {
  const cur = Number(shared(REV_KEY) ?? 0);
  setShared(REV_KEY, cur + 1);
}

export function defaultWorkers() {
  return [
    { id: "w-analyst-1", name: "Dhisa", role: "analyst", track: "discuss", label: "Lead Analyst", command: ["agy"], status: "idle", current_task: null, current_title: null, terminal: null, color: "#a78bfa" },
    { id: "w-analyst-2", name: "Gendhis", role: "analyst", track: "discuss", label: "System Analyst", command: ["agy"], status: "idle", current_task: null, current_title: null, terminal: null, color: "#c084fc" },
    { id: "w-fe-1", name: "Nanas", role: "worker", track: "A", label: "Frontend Architect", command: ["agy"], status: "idle", current_task: null, current_title: null, terminal: null, color: "#22d3ee" },
    { id: "w-fe-2", name: "Kael", role: "worker", track: "A", label: "UI Engineer", command: ["agy"], status: "idle", current_task: null, current_title: null, terminal: null, color: "#38bdf8" },
    { id: "w-be-1", name: "Glo", role: "worker", track: "B", label: "Backend Architect", command: ["agy"], status: "idle", current_task: null, current_title: null, terminal: null, color: "#facc15" },
    { id: "w-be-2", name: "Bima", role: "worker", track: "B", label: "API Engineer", command: ["agy"], status: "idle", current_task: null, current_title: null, terminal: null, color: "#fb923c" },
    { id: "w-verify-1", name: "Raka", role: "verifier", track: "C", label: "Lead Verifier", command: ["agy"], status: "idle", current_task: null, current_title: null, terminal: null, color: "#fb7185" },
    { id: "w-deployer-1", name: "Sora", role: "deployer", track: "deploy", label: "Release Deployer", command: ["agy"], status: "idle", current_task: null, current_title: null, terminal: null, color: "#a3e635" },
  ];
}

export function defaultNotes() {
  return {
    version: 1,
    notes: [],
  };
}

export function defaultDiscussions() {
  return {
    version: 1,
    discussions: [],
  };
}

export function defaultState() {
  return {
    version: 1,
    current_version: "v0.1.0",
    pipeline: {
      raw_note: "idle",
      discuss: "idle",
      options: "idle",
      planner: "idle",
      track_a: "idle",
      track_b: "idle",
      track_c: "idle",
      deployer: "idle",
    },
    events: [],
    releases: [],
  };
}

/** Picks the active local project directory from custom override, focused pane, space, or home. */
export function resolveProjectDir() {
  const f = focused();
  const spList = spaces();
  const activeSpace = spList.find((s) => s.active) ?? spList[0] ?? null;
  const pn = panes();
  const focusedPane = f?.pane ? pn.find((p) => p.pane === f.pane) : null;
  const customDir = String(shared(CUSTOM_DIR_KEY) ?? "").trim();

  if (customDir) {
    const parts = customDir.split("/").filter(Boolean);
    return {
      dir: customDir,
      remote: false,
      machine: activeSpace?.machine ?? null,
      projectName: parts[parts.length - 1] || customDir,
      spaceId: activeSpace?.id ?? null,
      isCustom: true,
    };
  }

  const cwd = focusedPane?.cwd || activeSpace?.folder || "";
  if (activeSpace?.machine) {
    const slug = `${activeSpace.machine}-${activeSpace.name || "space"}`.replace(/[^a-zA-Z0-9._-]/g, "_");
    return {
      dir: `${appHome()}/data/imdo/${slug}`,
      remote: true,
      machine: activeSpace.machine,
      projectName: activeSpace.name || activeSpace.machine,
      spaceId: activeSpace.id,
      remoteFolder: cwd || "",
      isCustom: false,
    };
  }
  const cleanDir = cwd && cwd !== home() ? cwd : `${appHome()}/data/imdo/global`;
  const parts = cleanDir.split("/").filter(Boolean);
  const projectName = activeSpace?.name || parts[parts.length - 1] || "workspace";
  return { dir: cleanDir, remote: false, machine: null, projectName, spaceId: activeSpace?.id ?? null, isCustom: false };
}

function imdoBase(info) {
  return info.remote ? info.dir : `${info.dir}/.imdo`;
}

async function readJsonSafe(path, fallback) {
  try {
    const raw = await readTextFile(path);
    if (!raw) return { data: fallback, raw: null };
    const parsed = JSON.parse(raw);
    return { data: parsed, raw };
  } catch {
    return { data: fallback, raw: null };
  }
}

async function ensureDir(dir) {
  if (checking()) return;
  try {
    await exec("mkdir", ["-p", dir], { timeout: 5000 });
  } catch {
    // ignore mkdir errors during fallback
  }
}

export async function writeImdoJson(fileName, data, info = resolveProjectDir()) {
  if (checking()) return false;
  const base = imdoBase(info);
  await ensureDir(base);
  const path = `${base}/${fileName}`;
  const text = JSON.stringify(data, null, 2) + "\n";
  let ok = false;
  try {
    const prev = await readTextFile(path);
    await writeTextFile(path, text, prev ?? null);
    ok = true;
  } catch {
    try {
      const prev = await readTextFile(path);
      await writeTextFile(path, text, prev ?? null);
      ok = true;
    } catch (e) {
      notify({
        title: `Failed to save ${fileName}`,
        body: String(e?.message ?? e).slice(0, 120),
        level: "error",
        timeout: 4500,
      });
      return false;
    }
  }

  // Mark timestamp immediately so background remote polling won't revert this local write!
  const writeKey = `${info?.machine ?? "local"}|${fileName}`;
  if (ok) {
    lastLocalWriteAt.set(writeKey, Date.now());
    bumpRev();
  }

  // Mirror state to remote project folder sequentially via base64 so rapid clicks NEVER arrive out of order!
  if (info?.remote && info?.machine && info?.remoteFolder) {
    const prevChain = remoteWriteChain.get(writeKey) ?? Promise.resolve();
    const remoteDir = `${info.remoteFolder.replace(/\/$/, "")}/.imdo`;
    const mach = info.machine;
    const nextChain = prevChain
      .catch(() => {})
      .then(async () => {
        try {
          await exec(
            "bash",
            [
              "-c",
              `B64=$(base64 -w0 < "$4"); hc exec --on "$1" "mkdir -p '$2' && printf '%s' '$B64' | base64 -d > '$2/$3'"`,
              "_",
              mach,
              remoteDir,
              fileName,
              path,
            ],
            { timeout: 12000 }
          );
          lastLocalWriteAt.set(writeKey, Date.now());
        } catch {
          // local copy is already safely persisted
        }
      });
    remoteWriteChain.set(writeKey, nextChain);
  }

  return ok;
}

/** Pulls remote JSON if non-empty & valid AND mirrors it to local disk cache for offline resilience.
 *  Skips overwriting local file for 15s after a local write to prevent stale poll clobbering! */
async function readJsonWithRemote(info, fileName, fallback) {
  const localPath = `${imdoBase(info)}/${fileName}`;
  const writeKey = `${info?.machine ?? "local"}|${fileName}`;
  const recentWrite = Date.now() - (lastLocalWriteAt.get(writeKey) ?? 0) < 15000;
  if (recentWrite) {
    return readJsonSafe(localPath, fallback);
  }
  if (info?.remote && info?.machine && info?.remoteFolder && !checking()) {
    try {
      const remotePath = `${info.remoteFolder.replace(/\/$/, "")}/.imdo/${fileName}`;
      const rawRemote = await readTextFile(remotePath, { on: info.machine });
      if (rawRemote && rawRemote.trim().length > 2) {
        const parsed = JSON.parse(rawRemote);
        try {
          const prevLocal = await readTextFile(localPath);
          if (prevLocal !== rawRemote) {
            await ensureDir(imdoBase(info));
            await writeTextFile(localPath, rawRemote, prevLocal ?? null);
          }
        } catch {
          // ignore cache write failure
        }
        return { data: parsed, raw: rawRemote, fromRemote: true };
      }
    } catch {
      // remote offline/empty/unreachable — fall back to local disk cache
    }
  }
  return readJsonSafe(localPath, fallback);
}

/** Normalizes discussions.json regardless of whether an agent wrote `discussions` or `items`, `prompt` or `question`, etc. */
export function normalizeDiscussions(data) {
  const rawList = Array.isArray(data?.discussions)
    ? data.discussions
    : Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data)
        ? data
        : [];
  return rawList
    .filter((d) => d && typeof d === "object")
    .map((d, idx) => {
      const rawStatus = String(d.status ?? "awaiting_user").toLowerCase();
      const questions = Array.isArray(d.questions)
        ? d.questions.map((q, qi) => {
            const recKey = typeof q.recommended === "string" ? q.recommended.toUpperCase() : null;
            const opts = Array.isArray(q.options)
              ? q.options.map((o, oi) => {
                  const key = String(o.key ?? String.fromCharCode(65 + oi)).toUpperCase();
                  const rawLabel = String(o.label ?? o.title ?? `Option ${key}`);
                  const isRec = Boolean(o.recommended) || (recKey !== null && key === recKey) || /\(recommended\)/i.test(rawLabel);
                  return {
                    key,
                    label: rawLabel.replace(/\s*\(recommended\)\s*/gi, "").trim(),
                    description: String(o.description ?? o.detail ?? ""),
                    pros: String(o.pros ?? ""),
                    cons: String(o.cons ?? ""),
                    recommended: isRec,
                  };
                })
              : [];
            return {
              id: String(q.id ?? `Q${qi + 1}`),
              category: q.category ?? "",
              title: String(q.title ?? ""),
              prompt: String(q.prompt ?? q.question ?? q.title ?? `Question ${qi + 1}`),
              context: String(q.context ?? ""),
              technical_note: String(q.technical_note ?? ""),
              options: opts,
              selected: q.selected ?? q.chosen ?? null,
              custom_note: String(q.custom_note ?? ""),
            };
          })
        : [];

      const allChosen = questions.length > 0 && questions.every((q) => Boolean(q.selected));
      let status = "awaiting_user";
      if (rawStatus === "planned") status = "planned";
      else if (rawStatus === "decided" || allChosen) status = "decided";
      else status = "awaiting_user";

      return {
        id: String(d.id ?? `D${String(idx + 1).padStart(2, "0")}`),
        note_id: d.note_id ?? (/^N\d+$/i.test(String(d.id ?? "")) ? String(d.id) : null),
        topic: String(d.topic ?? d.title ?? d.id ?? "Discussion"),
        slug: String(d.slug ?? ""),
        status,
        summary: String(d.summary ?? d.raw_note ?? ""),
        questions,
        created_at: d.created_at ?? null,
        updated_at: d.updated_at ?? null,
      };
    });
}

function parseTaskStatus(text) {
  if (/COMPLETED|SELESAI/i.test(text)) return "completed";
  if (/IN[_\s-]*PROGRESS/i.test(text)) return "in_progress";
  return "pending";
}

function parseTaskFile(path, fileName, content, locksSet, folder) {
  const matchId = fileName.match(/^([ABC]\d+)-task-(.+)\.md$/i);
  if (!matchId) return null;
  const id = matchId[1].toUpperCase();
  const track = id[0];
  const slugTitle = matchId[2].replace(/-/g, " ");
  const titleMatch = content.match(/^#\s+(?:Task\s+[A-Z0-9]+[:\s-]*)?(.+)$/m);
  const title = (titleMatch?.[1] ?? slugTitle).replace(/^[A-Z]\d+\s*[-:]\s*/i, "").trim();
  const statusLine = content.match(/(?:\*\*Status\*\*|Status)\s*[:|]\s*(.+)/i)?.[1] ?? "";
  let status = parseTaskStatus(statusLine || content.slice(0, 600));
  if (locksSet.has(id)) status = "in_progress";
  const assignee = content.match(/(?:\*\*Assignee\*\*|Assignee)\s*[:|]\s*([^\n|]+)/i)?.[1]?.trim() ?? (track === "A" ? "Frontend Architect" : track === "B" ? "Backend Engineer" : "Lead Verifier");
  return { id, track, title, status, assignee, path, fileName, folder, locked: locksSet.has(id) };
}

/** Scans docs/improvements/ (local OR remote!) in ONE fast bash call for real tasks, locks & git version. */
async function scanTasks(info) {
  if (checking()) return { tasks: [], activeFolder: null, trackers: [], gitVersion: null };
  const targetDir = info.remote ? info.remoteFolder : info.dir;
  if (!targetDir) return { tasks: [], activeFolder: null, trackers: [], gitVersion: null };

  const script = `
    DIR="$1"
    GITV=""
    if [ -d "$DIR/.git" ]; then
      GITV=$(git -C "$DIR" describe --tags --abbrev=0 2>/dev/null || true)
    fi
    HAS_DEV=0; DEV_HINT=""
    HAS_PROD=0; PROD_HINT=""
    if [ -d "$DIR/.agent/skills/deploy-dev" ]; then HAS_DEV=1; DEV_HINT="/deploy-dev"
    elif [ -d "$DIR/.agent/skills/deploy" ]; then HAS_DEV=1; DEV_HINT="/deploy"
    elif [ -f "$DIR/deploy-dev.sh" ]; then HAS_DEV=1; DEV_HINT="./deploy-dev.sh"
    elif [ -f "$DIR/deploy.sh" ]; then HAS_DEV=1; DEV_HINT="./deploy.sh"
    fi
    if [ -d "$DIR/.agent/skills/deploy-prod" ]; then HAS_PROD=1; PROD_HINT="/deploy-prod"
    elif [ -f "$DIR/deploy-prod.sh" ]; then HAS_PROD=1; PROD_HINT="./deploy-prod.sh"
    fi
    echo "DEPLOY::$HAS_DEV||$DEV_HINT||$HAS_PROD||$PROD_HINT"
    IMP=""
    if [ -d "$DIR/docs/improvements" ]; then
      IMP=$(ls -1d "$DIR/docs/improvements"/*_improvements 2>/dev/null | sort | tail -n 1 || true)
    fi
    echo "GITV::$GITV"
    echo "IMP::$IMP"
    if [ -n "$IMP" ] && [ -d "$IMP/tasks" ]; then
      if [ -d "$IMP/tasks/.locks" ]; then
        for l in "$IMP/tasks/.locks"/*.lock; do
          [ -f "$l" ] && echo "LOCK::$(basename "$l" .lock)"
        done
      fi
      for m in "$IMP/tasks"/00-master-tracker-*.md; do
        [ -f "$m" ] || continue
        echo "TRACKER::$m"
        grep -iE '^\\s*\\|\\s*[^|]*\\b[ABC][0-9]+\\b' "$m" 2>/dev/null | while IFS= read -r row; do
          printf 'MSTATUS::%s\\n' "$row"
        done
      done
      for t in "$IMP/tasks"/[ABC][0-9]*-task-*.md; do
        [ -f "$t" ] || continue
        FN=$(basename "$t")
        TITLE=$(head -n 15 "$t" | grep -m 1 '^#' | sed 's/^#\\+ *//' || true)
        STATUS=$(grep -iE 'Status.*[:|]' "$t" 2>/dev/null | head -n 1 || true)
        ASSIGNEE=$(head -n 30 "$t" | grep -iE 'Assignee.*[:|]' | head -n 1 || true)
        printf 'TASK_ROW::%s||%s||%s||%s||%s\\n' "$t" "$FN" "$TITLE" "$STATUS" "$ASSIGNEE"
      done
    fi
  `;
  try {
    const res = await exec("bash", ["-c", script, "_", targetDir], {
      on: info.remote ? info.machine : null,
      timeout: 12000,
    });
    const lines = (res.stdout ?? "").split("\n").filter(Boolean);
    let gitVersion = null;
    let activeFolder = null;
    let deployEnvs = { hasDev: false, devHint: "", hasProd: false, prodHint: "" };
    const locks = new Set();
    const trackers = [];
    const trackerStatuses = new Map();
    const tasks = [];

    for (const ln of lines) {
      if (ln.startsWith("GITV::")) gitVersion = ln.slice(6).trim() || null;
      else if (ln.startsWith("DEPLOY::")) {
        const [hd, dh, hp, ph] = ln.slice(8).split("||");
        deployEnvs = { hasDev: hd === "1", devHint: dh || "", hasProd: hp === "1", prodHint: ph || "" };
      }
      else if (ln.startsWith("IMP::")) activeFolder = ln.slice(5).trim() || null;
      else if (ln.startsWith("LOCK::")) locks.add(ln.slice(6).trim().toUpperCase());
      else if (ln.startsWith("TRACKER::")) trackers.push(ln.slice(9).trim());
      else if (ln.startsWith("MSTATUS::")) {
        const row = ln.slice(9);
        const idM = row.match(/\b([ABC]\d{1,3})\b/i);
        if (idM) {
          const idKey = idM[1].toUpperCase();
          if (/COMPLETED|SELESAI|DONE|🟢/i.test(row)) trackerStatuses.set(idKey, "completed");
          else if (/IN[_\s-]*PROGRESS|🔵/i.test(row)) trackerStatuses.set(idKey, "in_progress");
          else if (!trackerStatuses.has(idKey)) trackerStatuses.set(idKey, "pending");
        }
      }
      else if (ln.startsWith("TASK_ROW::")) {
        const [path, fileName, rawTitle, rawStatus, rawAssignee] = ln.slice(10).split("||");
        const matchId = (fileName ?? "").match(/^([ABC]\d+)-task-(.+)\.md$/i);
        if (!matchId) continue;
        const id = matchId[1].toUpperCase();
        const track = id[0];
        const slugTitle = matchId[2].replace(/-/g, " ");
        const title = (rawTitle || slugTitle)
          .replace(/^(?:Task\s+)?[ABC]\d+\s*[-:]\s*/i, "")
          .replace(/`/g, "")
          .trim();
        let status = rawStatus ? parseTaskStatus(rawStatus) : (trackerStatuses.get(id) ?? "pending");
        if (trackerStatuses.get(id) === "completed") status = "completed";
        if (locks.has(id)) status = "in_progress";
        const assigneeMatch = (rawAssignee ?? "").match(/(?:Assignee\**\s*[:|]\s*)(.+)/i);
        const assignee = assigneeMatch?.[1]?.replace(/\|.*$/, "").replace(/\*+/g, "").trim()
          || (track === "A" ? "Frontend Architect" : track === "B" ? "Backend Engineer" : "Lead Verifier");
        tasks.push({ id, track, title, status, assignee, path, fileName, folder: activeFolder, locked: locks.has(id) });
      }
    }

    tasks.sort((a, b) => {
      if (a.track !== b.track) return a.track.localeCompare(b.track);
      const na = parseInt(a.id.slice(1), 10) || 0;
      const nb = parseInt(b.id.slice(1), 10) || 0;
      return na - nb;
    });
    return { tasks, activeFolder, trackers, gitVersion, deployEnvs };
  } catch {
    return { tasks: [], activeFolder: null, trackers: [], gitVersion: null, deployEnvs: { hasDev: false, devHint: "", hasProd: false, prodHint: "" } };
  }
}

/** Detects overlapping file claims or duplicate task assignments between active workers. */
export function detectOverlaps(claims = [], workers = []) {
  const activeClaims = claims.filter((c) => c && c.status !== "released");
  const found = [];

  for (let i = 0; i < activeClaims.length; i++) {
    for (let j = i + 1; j < activeClaims.length; j++) {
      const a = activeClaims[i];
      const b = activeClaims[j];
      if (!a.worker || !b.worker || a.worker === b.worker) continue;
      const filesA = Array.isArray(a.files) ? a.files : [];
      const filesB = Array.isArray(b.files) ? b.files : [];
      for (const fa of filesA) {
        for (const fb of filesB) {
          if (fa === fb || fa.startsWith(fb + "/") || fb.startsWith(fa + "/")) {
            found.push({
              id: `AUTO-${a.task_id || i}-${b.task_id || j}`,
              status: "open",
              kind: "file_overlap",
              target: fa === fb ? fa : `${fa} <-> ${fb}`,
              workers: [a.worker, b.worker],
              tasks: [a.task_id, b.task_id].filter(Boolean),
              summary: `${a.worker} (${a.task_id}) dan ${b.worker} (${b.task_id}) mengklaim file yang sama/overlap.`,
              auto: true,
            });
          }
        }
      }
    }
  }

  // Also detect two configured workers simultaneously assigned the same task ID.
  const byTask = new Map();
  for (const w of workers) {
    if (!w.current_task || w.status === "idle" || w.status === "done") continue;
    const prev = byTask.get(w.current_task);
    if (prev && prev.id !== w.id) {
      found.push({
        id: `AUTO-TASK-${w.current_task}`,
        status: "open",
        kind: "duplicate_task",
        target: w.current_task,
        workers: [prev.name, w.name],
        tasks: [w.current_task],
        summary: `${prev.name} dan ${w.name} sama-sama memegang task ${w.current_task}.`,
        auto: true,
      });
    } else {
      byTask.set(w.current_task, w);
    }
  }

  return found;
}

/** Loads complete harness snapshot from disk & merges live Herdr sessions. */
export async function loadSnapshot() {
  const info = resolveProjectDir();
  const base = imdoBase(info);
  const [notesRes, discRes, workersRes, claimsRes, conflictsRes, stateRes, scanned] = await Promise.all([
    readJsonWithRemote(info, "notes.json", defaultNotes()),
    readJsonWithRemote(info, "discussions.json", defaultDiscussions()),
    readJsonWithRemote(info, "workers.json", { version: 1, workers: defaultWorkers() }),
    readJsonWithRemote(info, "claims.json", { version: 1, claims: [] }),
    readJsonWithRemote(info, "conflicts.json", { version: 1, conflicts: [] }),
    readJsonWithRemote(info, "state.json", defaultState()),
    scanTasks(info),
  ]);

  const notes = Array.isArray(notesRes.data?.notes) ? notesRes.data.notes : [];
  const discussions = applyPendingOptions(info?.machine ?? null, normalizeDiscussions(discRes.data));
  const rawWorkers = Array.isArray(workersRes.data?.workers) && workersRes.data.workers.length > 0
    ? workersRes.data.workers
    : defaultWorkers();
  const claims = Array.isArray(claimsRes.data?.claims) ? claimsRes.data.claims : [];
  const storedConflicts = Array.isArray(conflictsRes.data?.conflicts) ? conflictsRes.data.conflicts : [];
  const autoOverlaps = detectOverlaps(claims, rawWorkers);
  const mergedConflictIds = new Set(storedConflicts.map((c) => c.id));
  const conflicts = [
    ...storedConflicts,
    ...autoOverlaps.filter((a) => !mergedConflictIds.has(a.id)),
  ];
  const state = { ...defaultState(), ...(stateRes.data ?? {}) };
  if (scanned.gitVersion) state.current_version = scanned.gitVersion;

  return {
    info,
    base,
    notes,
    discussions,
    workers: rawWorkers,
    claims,
    conflicts,
    state,
    tasks: scanned.tasks,
    activeFolder: scanned.activeFolder,
    trackers: scanned.trackers,
    deployEnvs: scanned.deployEnvs ?? { hasDev: false, devHint: "", hasProd: false, prodHint: "" },
    loadedAt: Date.now(),
  };
}

function machineOfAddress(addr) {
  if (!addr || typeof addr !== "string") return null;
  const idx = addr.indexOf("/");
  return idx > 0 ? addr.slice(0, idx) : null;
}

/** Merges configured workers with live Herdr agent/terminal sessions. */
export function mergeLiveWorkers(configuredWorkers = [], tasks = []) {
  const liveAgents = agents();
  const liveTerminals = terminals();
  const livePanes = panes();
  const activeSpace = spaces().find((s) => s.active) ?? null;
  const activeMachine = activeSpace?.machine ?? null;
  const matchedTerminals = new Set();
  const claimedTaskIds = new Set();

  const merged = configuredWorkers.map((w) => {
    const nameLower = (w.name ?? "").toLowerCase();
    // Match strictly against live agents on the currently active machine.
    const matchedAgent = liveAgents.find((a) => {
      const am = machineOfAddress(a.address);
      if (am !== activeMachine) return false;
      if (w.terminal && a.address === w.terminal) return true;
      const tabL = (a.tab_name ?? "").toLowerCase();
      const paneL = (a.pane_name ?? "").toLowerCase();
      const titleL = (a.title ?? "").toLowerCase();
      if (nameLower && (tabL.includes(nameLower) || paneL.includes(nameLower) || titleL.includes(nameLower))) return true;
      return false;
    });
    const matchedTerm = !matchedAgent
      ? liveTerminals.find((tr) => {
          const tm = machineOfAddress(tr.address);
          if (tm !== activeMachine) return false;
          const lbl = tr.labels?.["herdr.worker"] ?? "";
          return (w.terminal && tr.address === w.terminal) || (lbl && lbl.toLowerCase() === nameLower);
        })
      : null;

    const assignedTask =
      (w.current_task ? tasks.find((tk) => tk.id === w.current_task && !claimedTaskIds.has(tk.id)) : null) ??
      (w.track && ["A", "B", "C"].includes(w.track)
        ? tasks.find((tk) => tk.track === w.track && tk.status === "in_progress" && !claimedTaskIds.has(tk.id))
        : null);
    if (assignedTask) claimedTaskIds.add(assignedTask.id);

    let status = w.status ?? "idle";
    let terminal = w.terminal ?? null;
    let pane = null;
    let liveTitle = w.current_title ?? null;

    if (matchedAgent) {
      matchedTerminals.add(matchedAgent.address);
      status = matchedAgent.status ?? "idle";
      terminal = matchedAgent.address;
      pane = matchedAgent.pane;
      liveTitle = assignedTask ? `${assignedTask.id} · ${assignedTask.title}` : (matchedAgent.title || w.current_title || matchedAgent.program?.name || "Active session");
    } else if (matchedTerm) {
      matchedTerminals.add(matchedTerm.address);
      status = matchedTerm.status ?? "idle";
      terminal = matchedTerm.address;
      const p = livePanes.find((pn) => pn.terminal === matchedTerm.address);
      pane = p?.pane ?? null;
      liveTitle = assignedTask ? `${assignedTask.id} · ${assignedTask.title}` : (matchedTerm.title || w.current_title || "Active terminal");
    } else if (assignedTask) {
      status = assignedTask.status === "in_progress" ? "working" : status;
      liveTitle = `${assignedTask.id} · ${assignedTask.title}`;
    } else {
      terminal = null;
    }

    return {
      ...w,
      status,
      terminal,
      pane,
      machine: activeMachine,
      liveTitle,
      app: matchedAgent?.program?.name ?? matchedAgent?.app ?? "agy",
      focused: Boolean(matchedAgent?.focused),
      pinned: Boolean(matchedAgent?.pinned),
      unmanaged: false,
    };
  });

  // Also surface active live Herdr agent sessions (tagged with their own machine).
  for (const a of liveAgents) {
    if (matchedTerminals.has(a.address)) continue;
    const am = machineOfAddress(a.address);
    const tabIsNum = /^\d+$/.test(String(a.tab_name ?? "").trim());
    const displayName = a.pane_name || (!tabIsNum && a.tab_name ? a.tab_name : (a.program?.name || a.app || a.address));
    const displaySub = `${a.space_name || "workspace"} · ${a.address}`;
    merged.push({
      id: `live-${a.address}`,
      name: displayName,
      role: "session",
      track: "live",
      label: displaySub,
      status: a.status ?? "idle",
      terminal: a.address,
      pane: a.pane,
      machine: am,
      liveTitle: a.title || a.program?.name || "Active agent session",
      app: a.program?.name ?? a.app ?? "agent",
      color: "#60a5fa",
      focused: Boolean(a.focused),
      pinned: Boolean(a.pinned),
      unmanaged: true,
    });
  }

  return merged;
}

/** Derives n8n-style pipeline node statuses dynamically from live snapshot + workers. */
export function computePipelineNodes(snapshot, mergedWorkers) {
  const notes = snapshot?.notes ?? [];
  const discs = snapshot?.discussions ?? [];
  const tasks = snapshot?.tasks ?? [];
  const statePipe = snapshot?.state?.pipeline ?? {};

  const rawNotes = notes.filter((n) => n.status === "raw");
  const discussingNotes = notes.filter((n) => n.status === "discussing");
  const awaitingDiscs = discs.filter((d) => d.status === "awaiting_user");
  const decidedDiscs = discs.filter((d) => d.status === "decided");

  const tA = tasks.filter((t) => t.track === "A");
  const tB = tasks.filter((t) => t.track === "B");
  const tC = tasks.filter((t) => t.track === "C");
  const trackStatus = (list, fallback) => {
    if (list.length === 0) return fallback ?? "idle";
    if (list.some((x) => x.status === "in_progress")) return "working";
    if (list.every((x) => x.status === "completed")) return "done";
    return "pending";
  };

  const trackADone = tA.filter((t) => t.status === "completed").length;
  const trackBDone = tB.filter((t) => t.status === "completed").length;
  const trackCDone = tC.filter((t) => t.status === "completed").length;

  const analysts = mergedWorkers.filter((w) => w.role === "analyst");
  const feWorkers = mergedWorkers.filter((w) => !w.unmanaged && w.track === "A");
  const beWorkers = mergedWorkers.filter((w) => !w.unmanaged && w.track === "B");
  const verWorkers = mergedWorkers.filter((w) => !w.unmanaged && w.track === "C");
  const depWorkers = mergedWorkers.filter((w) => w.role === "deployer");
  const namesOf = (list, fallback) => (list.length > 0 ? list.map((w) => w.name).join(", ") : fallback);
  const anyWorking = (list) => list.some((w) => w.status === "working" || w.status === "in_progress");
  const primaryOf = (list) => list.find((w) => w.status === "working") ?? list[0] ?? null;

  const allDone = tasks.length > 0 && tasks.every((t) => t.status === "completed");

  return [
    {
      id: "raw_note",
      title: "Raw Notes",
      subtitle: "/notes inbox",
      worker: "User",
      status: rawNotes.length > 0 ? "pending" : notes.length > 0 ? "done" : "idle",
      metric: `${rawNotes.length} raw / ${notes.length} all`,
      col: 0, row: 1,
      color: "#a78bfa",
    },
    {
      id: "discuss",
      title: "System Analyst",
      subtitle: `/discuss · ${analysts.length || 2}x`,
      worker: namesOf(analysts, "Dhisa, Gendhis"),
      terminal: primaryOf(analysts)?.terminal ?? null,
      status: anyWorking(analysts) ? "working" : (discussingNotes.length > 0 || awaitingDiscs.length > 0) ? "blocked" : discs.length > 0 ? "done" : "idle",
      metric: `${discs.length} topics`,
      col: 1, row: 1,
      color: "#a78bfa",
    },
    {
      id: "options",
      title: "User Options",
      subtitle: "A / B / C Picker",
      worker: "You",
      status: awaitingDiscs.length > 0 ? "blocked" : decidedDiscs.length > 0 ? "done" : statePipe.options ?? "idle",
      metric: awaitingDiscs.length > 0 ? `${awaitingDiscs.length} waiting` : `${decidedDiscs.length} ready`,
      col: 2, row: 1,
      color: "#facc15",
    },
    {
      id: "planner",
      title: "PRD Planner",
      subtitle: "/improvements",
      worker: namesOf(analysts, "Dhisa, Gendhis"),
      status: decidedDiscs.length > 0 ? "pending" : tasks.length > 0 ? "done" : statePipe.planner ?? "idle",
      metric: `${tasks.length} tasks`,
      col: 3, row: 1,
      color: "#c084fc",
    },
    {
      id: "track_a",
      title: "Frontend (A)",
      subtitle: `Track A · ${feWorkers.length || 2}x`,
      worker: namesOf(feWorkers, "Nanas, Kael"),
      terminal: primaryOf(feWorkers)?.terminal ?? null,
      status: anyWorking(feWorkers) ? "working" : trackStatus(tA, statePipe.track_a),
      metric: `${trackADone}/${tA.length} done`,
      col: 4, row: 0,
      color: "#22d3ee",
    },
    {
      id: "track_b",
      title: "Backend (B)",
      subtitle: `Track B · ${beWorkers.length || 2}x`,
      worker: namesOf(beWorkers, "Glo, Bima"),
      terminal: primaryOf(beWorkers)?.terminal ?? null,
      status: anyWorking(beWorkers) ? "working" : trackStatus(tB, statePipe.track_b),
      metric: `${trackBDone}/${tB.length} done`,
      col: 4, row: 2,
      color: "#facc15",
    },
    {
      id: "track_c",
      title: "Verifier (C)",
      subtitle: "E2E & Cleanup",
      worker: namesOf(verWorkers, "Raka"),
      terminal: primaryOf(verWorkers)?.terminal ?? null,
      status: anyWorking(verWorkers) ? "working" : trackStatus(tC, statePipe.track_c),
      metric: `${trackCDone}/${tC.length} done`,
      col: 5, row: 1,
      color: "#fb7185",
    },
    {
      id: "deployer",
      title: "Deployer",
      subtitle: "/release-publish",
      worker: namesOf(depWorkers, "Sora"),
      terminal: primaryOf(depWorkers)?.terminal ?? null,
      status: anyWorking(depWorkers) ? "working" : allDone ? "pending" : (snapshot?.state?.releases?.length > 0 ? "done" : "idle"),
      metric: snapshot?.state?.current_version ?? "v0.1.0",
      col: 6, row: 1,
      color: "#a3e635",
    },
  ];
}
