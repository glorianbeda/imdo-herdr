import { readTextFile, writeTextFile, exec, notify, spaces, focused, agents, panes, terminals, appHome, home, shared, setShared, checking } from "herdr";

export const REV_KEY = "imdo.rev";
export const SNAPSHOT_KEY = "imdo.snapshot";
export const SNAP_SEQ_KEY = "imdo.snapSeq";
export const POLL_LOCK_KEY = "imdo.pollLock";
export const SELECTED_NODE_KEY = "imdo.selectedNode";
export const SELECTED_DISC_KEY = "imdo.selectedDiscussion";
export const ACTIVE_VIEW_KEY = "imdo.activeView";
export const CUSTOM_DIR_KEY = "imdo.customDir";
export const PENDING_OPTS_KEY = "imdo.pendingOptions";
export const SSH_ALIASES_KEY = "imdo.sshAliases";

let sshAliasesLoaded = false;

/** Parses ~/.ssh/config into { [HostName/IP]: HostAlias } so raw VPS IPs are hidden behind friendly aliases (e.g. fotola-id). */
export async function loadSshAliases() {
  if (checking()) return {};
  try {
    const raw = await readTextFile(`${home()}/.ssh/config`);
    if (!raw) return {};
    const map = {};
    let currentHosts = [];
    for (const rawLine of raw.split("\n")) {
      const line = rawLine.replace(/#.*$/, "").trim();
      if (!line) continue;
      const hm = line.match(/^Host\s+(.+)$/i);
      if (hm) {
        currentHosts = hm[1].split(/\s+/).filter((h) => h && !/[*?!]/.test(h));
        continue;
      }
      const nm = line.match(/^HostName\s+(\S+)/i);
      if (nm && currentHosts.length > 0) {
        const hostName = nm[1].trim();
        // Prefer the first concrete alias defined for this HostName
        if (hostName && !map[hostName]) {
          map[hostName] = currentHosts[0];
        }
      }
    }
    sshAliasesLoaded = true;
    setShared(SSH_ALIASES_KEY, map);
    return map;
  } catch {
    sshAliasesLoaded = true;
    return {};
  }
}

export function getSshAliases() {
  const cur = shared(SSH_ALIASES_KEY);
  return cur && typeof cur === "object" && !Array.isArray(cur) ? cur : {};
}

export function machineAlias(machine) {
  if (!machine) return "local";
  const m = String(machine).trim();
  const map = getSshAliases();
  return map[m] || m;
}

export function maskMachineIps(text) {
  if (!text) return text;
  let out = String(text);
  const map = getSshAliases();
  for (const [hostName, alias] of Object.entries(map)) {
    if (!hostName || !alias || hostName === alias) continue;
    if (out.includes(hostName)) {
      out = out.split(hostName).join(alias);
    }
  }
  return out;
}

export function formatTerminalLabel(addr) {
  if (!addr) return "";
  return maskMachineIps(addr);
}

// Tracks recent local writes so a background remote poll NEVER overwrites fresh user clicks with stale remote data!
const lastLocalWriteAt = new Map();
const remoteWriteChain = new Map();
const ensuredDirs = new Set();
const lastTasksCacheDigest = new Map();
let inflightSnapshot = null;
let inflightSnapshotKey = "";
let lastGoodSnapshot = null;
let lastGoodSnapshotKey = "";
let lastGoodSnapshotAt = 0;

function snapshotTargetKey(info) {
  return `${info?.machine ?? "local"}|${info?.dir ?? ""}|${info?.remoteFolder ?? ""}`;
}

export function publishSnapshot(snap) {
  if (!snap || typeof snap !== "object") return;
  try {
    setShared(SNAPSHOT_KEY, snap);
    const seq = Number(shared(SNAP_SEQ_KEY) ?? 0);
    setShared(SNAP_SEQ_KEY, seq + 1);
  } catch {
    // ignore shared serialization edge cases
  }
}

export function getSharedSnapshot() {
  const s = shared(SNAPSHOT_KEY);
  return s && typeof s === "object" && Array.isArray(s.tasks) ? s : null;
}

function tryAcquirePollLock(ownerId) {
  const cur = shared(POLL_LOCK_KEY);
  const now = Date.now();
  if (cur && typeof cur === "object" && cur.owner !== ownerId && now - Number(cur.at ?? 0) < 20000) {
    return false;
  }
  setShared(POLL_LOCK_KEY, { owner: ownerId, at: now });
  return true;
}

function releasePollLock(ownerId) {
  const cur = shared(POLL_LOCK_KEY);
  if (cur && typeof cur === "object" && cur.owner === ownerId) {
    setShared(POLL_LOCK_KEY, null);
  }
}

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
    const projectName = parts[parts.length - 1] || customDir;
    if (activeSpace?.machine) {
      const slug = `${activeSpace.machine}-${projectName}`.replace(/[^a-zA-Z0-9._-]/g, "_");
      return {
        dir: `${appHome()}/data/imdo/${slug}`,
        remote: true,
        machine: activeSpace.machine,
        projectName,
        spaceId: activeSpace.id,
        remoteFolder: customDir,
        isCustom: true,
      };
    }
    return {
      dir: customDir,
      remote: false,
      machine: null,
      projectName,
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
  if (checking() || !dir || ensuredDirs.has(dir)) return;
  try {
    await exec("mkdir", ["-p", dir], { timeout: 5000 });
    ensuredDirs.add(dir);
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
              `hc exec --on "$1" --stdin sh -c 'mkdir -p "$1" && cat > "$1/$2"' _ "$2" "$3" < "$4"`,
              "_",
              mach,
              remoteDir,
              fileName,
              path,
            ],
            { timeout: 15000 }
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

const STALE_LOCK_SECONDS = 1800; // 30 minutes
const SEP = ";;IMDO;;";

function parseTaskStatus(text) {
  const s = String(text ?? "").trim();
  if (!s) return null;
  // Check explicitly removed / superseded / duplicate / archived items FIRST (terminal, non-blocking!)
  if (/\b(REMOVED|DELETED|DIHAPUS|MERGED|SUPERSEDED|DUPLICATE|DUPLIKAT|SKIPPED|OBSOLETE|DEPRECATED|ARCHIVED|DROPPED)\b|⚪/iu.test(s)) {
    return "removed";
  }
  // Check negative / incomplete / blocked / interrupted signals FIRST so "belum selesai" or "not completed" never matches completed!
  if (/\b(BELUM\s+SELESAI|BELUM\s+DONE|NOT\s+COMPLETED|NOT\s+DONE|UNCOMPLETED|INCOMPLETE|BUKAN\s+SELESAI|PARTIAL|BLOCKED|TERTAHAN|FAILED|FAIL|ERROR|GAGAL)\b|(?:⛔|❌|🔴)/iu.test(s)) {
    return "blocked";
  }
  if (/\b(INTERRUPTED|DISCONNECTED|TERPUTUS|PUTUS|CRASH(?:ED)?|ABORTED|CANCEL(?:L)?ED|STALE|TIMEOUT)\b|(?:⚠️|🔌)/iu.test(s)) {
    return "interrupted";
  }
  if (/\b(IN[_\s-]*PROGRESS|RUNNING|WORKING|SEDANG\s+DIKERJAKAN)\b|🔵/iu.test(s)) {
    return "in_progress";
  }
  if (/\b(PENDING|TODO|WAITING|QUEUED|MENUNGGU|PLANNED|OPEN)\b|(?:🟡|⏳)/iu.test(s)) {
    return "pending";
  }
  if (/\b(COMPLETED|SELESAI|DONE|VERIFIED|PASSED)\b|🟢/iu.test(s)) {
    return "completed";
  }
  return null;
}

function isPureStatusCell(cell) {
  const cleaned = String(cell ?? "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, "")
    .replace(/\[[ xX]\]/g, "")
    .replace(/[*`~_\[\]()]/g, "")
    .trim();
  if (!cleaned) return false;
  return /^(?:all\s+tasks?\s+)?(?:completed|selesai|done|verified|passed|pending|in[\s_-]*progress|running|working|blocked|tertahan|interrupted|disconnected|terputus|putus|failed|fail|error|gagal|incomplete|partial|belum\s+selesai|not\s+completed|waiting|todo|open|queued|cancelled|canceled|aborted|stale|timeout|removed|deleted|dihapus|merged|superseded|duplicate|duplikat|skipped|obsolete|deprecated|archived|dropped)(?:\s*[:\/-]\s*.{0,40})?$/i.test(cleaned);
}

function extractTrackerRowInfo(row) {
  const cells = String(row ?? "")
    .split("|")
    .map((c) => c.trim())
    .filter((c) => c.length > 0 && !/^:?-{2,}:?$/.test(c));
  if (cells.length === 0) return null;

  // Task ID lives strictly in the first or second column (never match references inside description!)
  let id = null;
  let idIdx = -1;
  for (let i = 0; i < Math.min(2, cells.length); i++) {
    const m = cells[i].match(/^[*`\[\(\s]*([ABC]\d{1,3})\b/i);
    if (m) {
      id = m[1].toUpperCase();
      idIdx = i;
      break;
    }
  }
  if (!id) return null;

  // Status lives in its own cell (prefer pure status cell scanning right-to-left, never description prose!)
  // IMPORTANT: If a table row has NO status cell at all (e.g., an ownership/assignment summary table), return status: null so callers ignore it!
  let status = null;
  let statusIdx = -1;
  for (let i = cells.length - 1; i > idIdx; i--) {
    if (isPureStatusCell(cells[i])) {
      const parsed = parseTaskStatus(cells[i]);
      if (parsed) {
        status = parsed;
        statusIdx = i;
        break;
      }
    }
  }
  if (!status && cells.length > idIdx + 1) {
    // Fallback: inspect only the last cell (avoiding description cell) if it holds a status emoji
    const last = cells[cells.length - 1];
    if (/(?:🟢|🔵|🟡|⏳|⛔|❌|🔴|⚠️|🔌|⚪)/u.test(last)) {
      status = parseTaskStatus(last);
      statusIdx = cells.length - 1;
    }
  }

  // Pick a concise title from the column right after ID (skipping pure track/status cells)
  let title = "";
  for (let i = idIdx + 1; i < cells.length; i++) {
    if (i === statusIdx) continue;
    const c = cells[i].replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[*`]/g, "").trim();
    if (!c || /^(track\s*)?[ABC]$/i.test(c) || isPureStatusCell(c)) continue;
    title = c;
    break;
  }

  return { id, status, title };
}

function normalizeClaimStatus(raw) {
  const s = String(raw ?? "active").toLowerCase().trim();
  if (s === "released" || s === "completed" || s === "done" || s === "removed") return "released";
  if (s === "blocked" || s === "failed" || s === "error") return "blocked";
  if (s === "interrupted" || s === "disconnected" || s === "stale") return "interrupted";
  return "active";
}

function taskKey(folder, id) {
  return `${folder || "root"}::${String(id ?? "").toUpperCase()}`;
}

function isUnfinishedStatus(status) {
  const s = String(status ?? "pending").toLowerCase();
  return s !== "completed" && s !== "removed";
}

function readLocalTasksCachePath(info) {
  return `${imdoBase(info)}/tasks-cache.json`;
}

async function saveTasksCache(info, payload) {
  if (checking()) return;
  try {
    const digest = JSON.stringify({
      tasks: payload.tasks,
      activeFolder: payload.activeFolder,
      trackers: payload.trackers,
      gitVersion: payload.gitVersion,
      deployEnvs: payload.deployEnvs,
    });
    const cacheKey = snapshotTargetKey(info);
    if (lastTasksCacheDigest.get(cacheKey) === digest) return;
    const base = imdoBase(info);
    await ensureDir(base);
    const path = readLocalTasksCachePath(info);
    const prev = await readTextFile(path).catch(() => null);
    await writeTextFile(path, JSON.stringify(payload, null, 2) + "\n", prev ?? null);
    lastTasksCacheDigest.set(cacheKey, digest);
  } catch {
    // ignore local cache write errors
  }
}

async function loadTasksCache(info) {
  const res = await readJsonSafe(readLocalTasksCachePath(info), null);
  return res?.data && Array.isArray(res.data.tasks) ? res.data : null;
}

/** Scans ALL docs/improvements/*_improvements/ folders (local OR remote!) with offline cache fallback. */
async function scanTasks(info) {
  if (checking()) {
    return { tasks: [], activeFolder: null, trackers: [], gitVersion: null, deployEnvs: { hasDev: false, devHint: "", hasProd: false, prodHint: "" }, scanOffline: false, scanError: null, lastScanAt: null };
  }
  const targetDir = info.remote ? info.remoteFolder : info.dir;
  if (!targetDir) {
    return { tasks: [], activeFolder: null, trackers: [], gitVersion: null, deployEnvs: { hasDev: false, devHint: "", hasProd: false, prodHint: "" }, scanOffline: false, scanError: null, lastScanAt: null };
  }

  const script = `
    set -u
    DIR="$1"
    SEP="${SEP}"
    if [ ! -d "$DIR" ]; then
      echo "MISSING_DIR\${SEP}$DIR"
      exit 2
    fi
    NOW=$(date +%s)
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
    echo "DEPLOY\${SEP}\${HAS_DEV}\${SEP}\${DEV_HINT}\${SEP}\${HAS_PROD}\${SEP}\${PROD_HINT}"
    echo "GITV\${SEP}\${GITV}"
    if [ -d "$DIR/docs/improvements" ]; then
      for IMP in $(ls -1d "$DIR/docs/improvements"/*_improvements 2>/dev/null | sort || true); do
        [ -d "$IMP" ] || continue
        FN_IMP=$(basename "$IMP")
        echo "IMPDIR\${SEP}\${IMP}\${SEP}\${FN_IMP}"
        if [ -d "$IMP/tasks" ]; then
          if [ -d "$IMP/tasks/.locks" ]; then
            for l in "$IMP/tasks/.locks"/*.lock; do
              [ -f "$l" ] || continue
              LID=$(basename "$l" .lock)
              MTIME=$(stat -c %Y "$l" 2>/dev/null || stat -f %m "$l" 2>/dev/null || echo "$NOW")
              AGE=$((NOW - MTIME))
              META=$(head -n 1 "$l" 2>/dev/null | tr '\\r\\n' ' ' | sed "s/\${SEP}/ /g" | cut -c1-120 || true)
              printf 'LOCK%s%s%s%s%s%s%s%s\\n' "$SEP" "$IMP" "$SEP" "$LID" "$SEP" "$AGE" "$SEP" "$META"
            done
          fi
          for m in "$IMP/tasks"/00-master-tracker-*.md; do
            [ -f "$m" ] || continue
            printf 'TRACKER%s%s%s%s\\n' "$SEP" "$IMP" "$SEP" "$m"
            grep -E '^\\s*\\|' "$m" 2>/dev/null | while IFS= read -r row; do
              CLEAN_ROW=$(printf '%s' "$row" | tr '\\r\\n' ' ' | sed "s/\${SEP}/ /g")
              printf 'MSTATUS%s%s%s%s\\n' "$SEP" "$IMP" "$SEP" "$CLEAN_ROW"
            done
          done
          for t in "$IMP/tasks"/[ABC][0-9]*-*.md; do
            [ -f "$t" ] || continue
            FN=$(basename "$t")
            case "$FN" in
              00-master-tracker-*|.*) continue ;;
            esac
            TITLE=$(head -n 15 "$t" | grep -m 1 '^#' | sed 's/^#\\+ *//' | tr '\\r\\n' ' ' | sed "s/\${SEP}/ /g" || true)
            STATUS=$(head -n 45 "$t" | grep -iE '^\\s*([-*•]\\s+)?(\\*\\*)?Status(\\*\\*)?\\s*[:|]|^\\s*\\|\\s*(\\*\\*)?Status(\\*\\*)?\\s*\\|' 2>/dev/null | grep -viE 'sebelumnya|previous|transition|aturan|rule' | head -n 1 | tr '\\r\\n' ' ' | sed "s/\${SEP}/ /g" || true)
            ASSIGNEE=$(head -n 45 "$t" | grep -iE '^\\s*([-*•]\\s+)?(\\*\\*)?Assignee(\\*\\*)?\\s*[:|]|^\\s*\\|\\s*(\\*\\*)?Assignee(\\*\\*)?\\s*\\|' 2>/dev/null | head -n 1 | tr '\\r\\n' ' ' | sed "s/\${SEP}/ /g" || true)
            BLOCKER=$(head -n 65 "$t" | grep -iE '^\\s*([-*•]\\s+)?(\\*\\*)?(Blocker|Tertahan|Alasan|Reason)(\\*\\*)?\\s*[:|]' 2>/dev/null | head -n 1 | tr '\\r\\n' ' ' | sed "s/\${SEP}/ /g" | cut -c1-160 || true)
            FOLLOWUP=$(head -n 45 "$t" | grep -iE '^\\s*([-*•]\\s+)?(\\*\\*)?(Source\\s+Verifier\\s+Task|Follow[-\\s]?Up\\s+For)(\\*\\*)?\\s*[:|]' 2>/dev/null | head -n 1 | tr '\\r\\n' ' ' | sed "s/\${SEP}/ /g" | cut -c1-80 || true)
            printf 'TASK_ROW%s%s%s%s%s%s%s%s%s%s%s%s%s%s%s%s%s%s\\n' "$SEP" "$IMP" "$SEP" "$FN_IMP" "$SEP" "$t" "$SEP" "$FN" "$SEP" "$TITLE" "$SEP" "$STATUS" "$SEP" "$ASSIGNEE" "$SEP" "$BLOCKER" "$SEP" "$FOLLOWUP"
          done
        fi
      done
    fi
  `;
  try {
    const res = await exec("bash", ["-c", script, "_", targetDir], {
      on: info.remote ? info.machine : null,
      timeout: 15000,
    });
    if (typeof res.code === "number" && res.code !== 0) {
      throw new Error((res.stderr || res.stdout || `Scan failed (${res.code})`).trim());
    }
    const lines = (res.stdout ?? "").split("\n").filter(Boolean);
    let gitVersion = null;
    let activeFolder = null;
    let deployEnvs = { hasDev: false, devHint: "", hasProd: false, prodHint: "" };
    const impDirs = [];
    const locks = new Map();
    const trackers = [];
    const trackerEntries = new Map();
    const fileTasks = [];

    for (const ln of lines) {
      const parts = ln.split(SEP);
      const tag = parts[0];
      if (tag === "GITV") {
        gitVersion = (parts[1] ?? "").trim() || null;
      } else if (tag === "DEPLOY") {
        deployEnvs = {
          hasDev: parts[1] === "1",
          devHint: parts[2] || "",
          hasProd: parts[3] === "1",
          prodHint: parts[4] || "",
        };
      } else if (tag === "IMPDIR") {
        const imp = (parts[1] ?? "").trim();
        const folderName = (parts[2] ?? "").trim();
        if (imp) {
          impDirs.push({ imp, folderName });
          activeFolder = imp;
        }
      } else if (tag === "LOCK") {
        const imp = (parts[1] ?? "").trim();
        const id = (parts[2] ?? "").trim().toUpperCase();
        const ageSec = parseInt(parts[3] ?? "0", 10) || 0;
        const meta = (parts[4] ?? "").trim();
        if (imp && id) {
          locks.set(taskKey(imp, id), { imp, id, ageSec, meta, stale: ageSec > STALE_LOCK_SECONDS });
        }
      } else if (tag === "TRACKER") {
        if (parts[2]) trackers.push(parts[2].trim());
      } else if (tag === "MSTATUS") {
        const imp = (parts[1] ?? "").trim();
        const row = parts.slice(2).join(SEP);
        const infoRow = extractTrackerRowInfo(row);
        // Ignore markdown table rows without an explicit status column (e.g., assignment summary tables!)
        if (infoRow && infoRow.status && imp) {
          const k = taskKey(imp, infoRow.id);
          const prev = trackerEntries.get(k);
          // Never let a later "completed"/"removed" row overwrite an active/unfinished checklist row for the same ID!
          if (!prev || (!isUnfinishedStatus(prev.status) && isUnfinishedStatus(infoRow.status))) {
            trackerEntries.set(k, { ...infoRow, imp });
          } else if (!prev.title && infoRow.title) {
            trackerEntries.set(k, { ...prev, title: infoRow.title });
          }
        }
      } else if (tag === "TASK_ROW") {
        const imp = (parts[1] ?? "").trim();
        const folderName = (parts[2] ?? "").trim();
        const path = (parts[3] ?? "").trim();
        const fileName = (parts[4] ?? "").trim();
        const rawTitle = parts[5] ?? "";
        const rawStatus = parts[6] ?? "";
        const rawAssignee = parts[7] ?? "";
        const rawBlocker = parts[8] ?? "";
        const rawFollowup = parts[9] ?? "";
        const sourceVerifierMatch = rawFollowup.match(/\b(C\d{1,3})\b/i);
        const sourceVerifierTask = sourceVerifierMatch ? sourceVerifierMatch[1].toUpperCase() : null;
        const matchId = fileName.match(/^([ABC]\d+)-(?:task-)?(.+)\.md$/i);
        if (!matchId) continue;
        const id = matchId[1].toUpperCase();
        const track = id[0];
        const slugTitle = matchId[2].replace(/-/g, " ");
        const title = (rawTitle || slugTitle)
          .replace(/^(?:Task\s+)?[ABC]\d+\s*[-:]\s*/i, "")
          .replace(/`/g, "")
          .trim();
        const cleanStatusLine = rawStatus
          .replace(/^\s*[-*•]?\s*\|?\s*\*{0,2}Status\*{0,2}\s*[:|]\s*/i, "")
          .replace(/\|.*$/, "")
          .replace(/[`*]/g, "")
          .trim();
        const fileStatus = cleanStatusLine ? parseTaskStatus(cleanStatusLine) : null;
        const trackerInfo = trackerEntries.get(taskKey(imp, id)) ?? null;
        const trackerStatus = trackerInfo?.status ?? null;
        const lockInfo = locks.get(taskKey(imp, id)) ?? null;

        let status = fileStatus ?? trackerStatus ?? "pending";
        let statusMismatch = false;
        // Strict completion gate: if EITHER file OR tracker says NOT completed/removed, NEVER treat as completed!
        if (fileStatus && trackerStatus && fileStatus !== trackerStatus) {
          if ((fileStatus === "completed" || fileStatus === "removed") !== (trackerStatus === "completed" || trackerStatus === "removed")) {
            statusMismatch = true;
            status = isUnfinishedStatus(fileStatus) ? fileStatus : trackerStatus;
          } else if (fileStatus === "blocked" || trackerStatus === "blocked") {
            status = "blocked";
          } else if (fileStatus === "interrupted" || trackerStatus === "interrupted") {
            status = "interrupted";
          } else if (fileStatus === "in_progress" || trackerStatus === "in_progress") {
            status = "in_progress";
          }
        }

        const blockerClean = rawBlocker
          .replace(/^\s*[-*•]?\s*\|?\s*\*{0,2}(?:Blocker|Tertahan|Alasan|Reason)\*{0,2}\s*[:|]\s*/i, "")
          .replace(/\|.*$/, "")
          .replace(/\*+/g, "")
          .trim();

        let blockerReason = blockerClean || "";
        if (statusMismatch && !blockerReason) {
          blockerReason = `Status beda antara file (${fileStatus}) dan tracker (${trackerStatus})`;
        }

        if (lockInfo) {
          if (lockInfo.stale) {
            if (status !== "blocked") status = "interrupted";
            if (!blockerReason) {
              const mins = Math.round(lockInfo.ageSec / 60);
              blockerReason = `Lock stale (${mins}m) — kemungkinan koneksi terputus / crash`;
            }
          } else if (status !== "blocked") {
            status = "in_progress";
          }
        }

        const assigneeMatch = rawAssignee.match(/(?:Assignee\**\s*[:|]\s*)(.+)/i);
        const assignee = assigneeMatch?.[1]?.replace(/\|.*$/, "").replace(/\*+/g, "").trim()
          || (track === "A" ? "Frontend Architect" : track === "B" ? "Backend Engineer" : "Lead Verifier");

        fileTasks.push({
          key: taskKey(folderName, id),
          id,
          track,
          title,
          status,
          assignee,
          path,
          fileName,
          folder: imp,
          folderName,
          olderFolder: false,
          locked: Boolean(lockInfo),
          staleLock: Boolean(lockInfo?.stale),
          lockAgeSec: lockInfo?.ageSec ?? 0,
          statusMismatch,
          blockerReason: blockerReason || null,
          sourceVerifierTask,
          synthetic: false,
          source: "file",
        });
      }
    }

    const seenKeys = new Set(fileTasks.map((t) => taskKey(t.folder, t.id)));
    const folderNameByImp = new Map(impDirs.map((d) => [d.imp, d.folderName]));

    // Synthesize ONLY UNFINISHED tasks that appear in Master Tracker without a matching .md file!
    // (Never resurrect ⚪ REMOVED / 🟢 COMPLETED rows whose task file was intentionally deleted/archived.)
    for (const [k, te] of trackerEntries.entries()) {
      if (seenKeys.has(k)) continue;
      if (!isUnfinishedStatus(te.status)) continue;
      seenKeys.add(k);
      const folderName = folderNameByImp.get(te.imp) ?? te.imp.split("/").pop() ?? "tracker";
      const lockInfo = locks.get(k) ?? null;
      let status = te.status ?? "pending";
      let blockerReason = "Hanya ada di Master Tracker (file task tidak ditemukan)";
      if (lockInfo?.stale) {
        status = status === "blocked" ? "blocked" : "interrupted";
        blockerReason = `Lock stale (${Math.round(lockInfo.ageSec / 60)}m) · file task tidak ditemukan`;
      } else if (lockInfo && status !== "blocked") {
        status = "in_progress";
      }
      fileTasks.push({
        key: taskKey(folderName, te.id),
        id: te.id,
        track: te.id[0],
        title: te.title || `${te.id} (from tracker)`,
        status,
        assignee: te.id[0] === "A" ? "Frontend Architect" : te.id[0] === "B" ? "Backend Engineer" : "Lead Verifier",
        path: `${te.imp}/tasks`,
        fileName: "",
        folder: te.imp,
        folderName,
        olderFolder: false,
        locked: Boolean(lockInfo),
        staleLock: Boolean(lockInfo?.stale),
        lockAgeSec: lockInfo?.ageSec ?? 0,
        statusMismatch: false,
        blockerReason: isUnfinishedStatus(status) ? blockerReason : null,
        synthetic: true,
        source: "tracker",
      });
    }

    // Synthesize orphan locks (lockfile exists without matching task file or tracker row!)
    for (const [k, lk] of locks.entries()) {
      if (seenKeys.has(k)) continue;
      seenKeys.add(k);
      const folderName = folderNameByImp.get(lk.imp) ?? lk.imp.split("/").pop() ?? "lock";
      const track = /^[ABC]\d+$/i.test(lk.id) ? lk.id[0].toUpperCase() : "C";
      fileTasks.push({
        key: taskKey(folderName, lk.id),
        id: lk.id,
        track,
        title: `Orphan lock ${lk.id}${lk.meta ? ` · ${lk.meta.slice(0, 60)}` : ""}`,
        status: lk.stale ? "interrupted" : "in_progress",
        assignee: "Worker",
        path: `${lk.imp}/tasks/.locks/${lk.id}.lock`,
        fileName: `${lk.id}.lock`,
        folder: lk.imp,
        folderName,
        olderFolder: false,
        locked: true,
        staleLock: lk.stale,
        lockAgeSec: lk.ageSec,
        statusMismatch: false,
        blockerReason: lk.stale
          ? `Lock stale (${Math.round(lk.ageSec / 60)}m) tanpa file task — cek & selesaikan dulu`
          : "Lock aktif tanpa file task — belum terverifikasi selesai",
        synthetic: true,
        source: "lock",
      });
    }

    // Keep ALL tasks from latest folder + ALL UNFINISHED tasks from older folders!
    const tasks = fileTasks
      .map((tk) => ({ ...tk, olderFolder: Boolean(activeFolder && tk.folder && tk.folder !== activeFolder) }))
      .filter((tk) => !tk.olderFolder || isUnfinishedStatus(tk.status));

    tasks.sort((a, b) => {
      if (a.olderFolder !== b.olderFolder) return a.olderFolder ? -1 : 1;
      if (a.track !== b.track) return a.track.localeCompare(b.track);
      const na = parseInt(a.id.slice(1), 10) || 0;
      const nb = parseInt(b.id.slice(1), 10) || 0;
      return na - nb;
    });

    const lastScanAt = new Date().toISOString();
    const result = {
      tasks,
      activeFolder,
      trackers,
      gitVersion,
      deployEnvs,
      scanOffline: false,
      scanError: null,
      lastScanAt,
    };
    await saveTasksCache(info, result);
    return result;
  } catch (err) {
    const msg = String(err?.message ?? err ?? "Connection lost").slice(0, 140);
    const isExecBusy = /execs?\s+are\s+running\s+already|too\s+many\s+exec|exec\s+limit/i.test(msg);
    const cached = await loadTasksCache(info);
    if (isExecBusy && lastGoodSnapshot && lastGoodSnapshotKey === snapshotTargetKey(info)) {
      return {
        tasks: lastGoodSnapshot.tasks ?? [],
        activeFolder: lastGoodSnapshot.activeFolder ?? null,
        trackers: lastGoodSnapshot.trackers ?? [],
        gitVersion: lastGoodSnapshot.state?.current_version ?? null,
        deployEnvs: lastGoodSnapshot.deployEnvs ?? { hasDev: false, devHint: "", hasProd: false, prodHint: "" },
        scanOffline: false,
        scanBusy: true,
        scanError: null,
        lastScanAt: lastGoodSnapshot.lastScanAt ?? null,
      };
    }
    if (cached) {
      return {
        tasks: cached.tasks ?? [],
        activeFolder: cached.activeFolder ?? null,
        trackers: cached.trackers ?? [],
        gitVersion: cached.gitVersion ?? null,
        deployEnvs: cached.deployEnvs ?? { hasDev: false, devHint: "", hasProd: false, prodHint: "" },
        scanOffline: !isExecBusy,
        scanBusy: isExecBusy,
        scanError: isExecBusy ? null : msg,
        lastScanAt: cached.lastScanAt ?? null,
      };
    }
    return {
      tasks: [],
      activeFolder: null,
      trackers: [],
      gitVersion: null,
      deployEnvs: { hasDev: false, devHint: "", hasProd: false, prodHint: "" },
      scanOffline: !isExecBusy,
      scanBusy: isExecBusy,
      scanError: isExecBusy ? null : msg,
      lastScanAt: null,
    };
  }
}

/** Ensures unreleased claims, non-idle worker assignments, and open conflicts stay visible in Tasks! */
function reconcileTasksWithState(scannedTasks = [], claims = [], workers = [], conflicts = []) {
  const tasks = scannedTasks.map((t) => ({ ...t }));

  // 1. Unreleased claims MUST keep tasks open (or synthesize visible cards if missing / ad-hoc fix)
  for (const cl of claims) {
    if (!cl || typeof cl !== "object") continue;
    const cStatus = normalizeClaimStatus(cl.status);
    if (cStatus === "released") continue;
    const cid = String(cl.task_id ?? cl.id ?? "").trim().toUpperCase();
    if (!cid) continue;

    const targetStatus = cStatus === "blocked" ? "blocked" : cStatus === "interrupted" ? "interrupted" : "in_progress";
    const files = Array.isArray(cl.files) ? cl.files.filter(Boolean) : [];
    const defaultReason = cStatus === "blocked"
      ? `Claim blocked oleh ${cl.worker || "worker"}`
      : cStatus === "interrupted"
        ? `Claim terputus/stale oleh ${cl.worker || "worker"}`
        : `Claim aktif belum dilepas oleh ${cl.worker || "worker"}`;
    const reason = String(cl.blocker_reason ?? cl.reason ?? defaultReason);

    const matches = tasks.filter((t) => t.id.toUpperCase() === cid);
    if (matches.length > 0) {
      // Prefer an unfinished match; otherwise reopen the latest match so it cannot vanish as "completed"
      const target = matches.find((t) => isUnfinishedStatus(t.status)) ?? matches[matches.length - 1];
      target.unreleasedClaim = true;
      target.claimWorker = cl.worker || target.assignee;
      if (files.length > 0) target.claimFiles = files;
      if (target.status === "completed") {
        target.status = targetStatus;
        target.statusMismatch = true;
        target.blockerReason = target.blockerReason || `${reason} (claim belum dilepas padahal task ditandai completed)`;
      } else if (targetStatus === "blocked" || (targetStatus === "interrupted" && target.status !== "blocked")) {
        target.status = targetStatus;
        target.blockerReason = target.blockerReason || reason;
      } else if (target.status === "pending") {
        target.status = "in_progress";
        target.blockerReason = target.blockerReason || reason;
      }
    } else {
      const track = /^[ABC]\d+$/i.test(cid) ? cid[0].toUpperCase() : (["A", "B", "C"].includes(String(cl.track ?? "").toUpperCase()) ? String(cl.track).toUpperCase() : "C");
      const firstFile = files[0] ? String(files[0]).split("/").pop() : "";
      const title = String(cl.title || cl.summary || (firstFile ? `Unfinished fix: ${firstFile}` : `Active claim ${cid}`)).trim();
      tasks.push({
        key: taskKey("claim", cid),
        id: cid,
        track,
        title,
        status: targetStatus,
        assignee: cl.worker || "Worker",
        path: files[0] || "",
        fileName: "",
        folder: null,
        folderName: "claim",
        olderFolder: false,
        locked: false,
        staleLock: cStatus === "interrupted",
        lockAgeSec: 0,
        statusMismatch: false,
        unreleasedClaim: true,
        claimWorker: cl.worker || null,
        claimFiles: files,
        blockerReason: reason,
        synthetic: true,
        source: "claim",
      });
    }
  }

  // 2. Non-idle workers holding current_task:
  //    - If worker holds a completed/removed task WITHOUT any active lock or claim, DO NOT reopen it as WORKING!
  //    - If worker holds a missing task WITHOUT any active lock or claim, flag as stale/interrupted with a 1-click LEPAS action!
  for (const w of workers) {
    if (!w || !w.current_task) continue;
    const ws = String(w.status ?? "idle").toLowerCase();
    if (ws === "idle" || ws === "done" || ws === "completed") continue;
    const tid = String(w.current_task).trim().toUpperCase();
    const mapped = ws === "blocked" || ws === "error" || ws === "failed"
      ? "blocked"
      : ws === "interrupted" || ws === "disconnected"
        ? "interrupted"
        : "in_progress";
    const match = tasks.find((t) => t.id.toUpperCase() === tid && isUnfinishedStatus(t.status))
      ?? tasks.find((t) => t.id.toUpperCase() === tid);
    if (match) {
      if (match.status === "completed" || match.status === "removed") {
        // Only reopen a completed/removed task if backed by a REAL lock, unreleased claim, or explicit blocked/interrupted status!
        if (match.locked || match.unreleasedClaim || mapped === "blocked" || mapped === "interrupted") {
          match.status = mapped;
          match.statusMismatch = true;
          match.staleWorker = w.name;
          match.blockerReason = match.blockerReason || `${w.name} masih tercatat memegang task ini (${ws})`;
        } else {
          match.staleWorker = w.name;
        }
      } else if (mapped === "blocked" && match.status !== "blocked") {
        match.status = "blocked";
        match.staleWorker = w.name;
        match.blockerReason = match.blockerReason || w.current_title || `${w.name} blocked`;
      }
    } else if (/^[A-Z][A-Z0-9_-]*$/i.test(tid)) {
      const track = /^[ABC]\d+$/i.test(tid) ? tid[0].toUpperCase() : (["A", "B", "C"].includes(String(w.track ?? "").toUpperCase()) ? String(w.track).toUpperCase() : "C");
      tasks.push({
        key: taskKey("worker", `${w.id}-${tid}`),
        id: tid,
        track,
        title: w.current_title || `Assigned to ${w.name}`,
        status: mapped === "blocked" ? "blocked" : "interrupted",
        assignee: w.name,
        path: "",
        fileName: "",
        folder: null,
        folderName: "worker",
        olderFolder: false,
        locked: false,
        staleLock: false,
        lockAgeSec: 0,
        statusMismatch: false,
        unreleasedClaim: false,
        staleWorker: w.name,
        workerId: w.id,
        blockerReason: `${w.name} masih tercatat memegang ${tid} di workers.json (tanpa file/lock/claim aktif) — klik LEPAS jika sudah selesai.`,
        synthetic: true,
        source: "worker",
      });
    }
  }

  // 3. Open conflicts referencing task IDs prevent premature "completed"
  for (const cf of conflicts) {
    if (!cf || cf.status !== "open") continue;
    const cfTasks = Array.isArray(cf.tasks) ? cf.tasks : [];
    for (const rawId of cfTasks) {
      const cid = String(rawId ?? "").trim().toUpperCase();
      if (!cid) continue;
      const match = tasks.find((t) => t.id.toUpperCase() === cid);
      if (match) {
        match.openConflict = true;
        if (match.status === "completed") {
          match.status = "blocked";
          match.statusMismatch = true;
        }
        if (!match.blockerReason) {
          match.blockerReason = cf.summary || `Konflik terbuka: ${cf.target}`;
        }
      }
    }
  }

  tasks.sort((a, b) => {
    const rank = (s) => (s === "blocked" ? 0 : s === "interrupted" ? 1 : s === "in_progress" ? 2 : s === "pending" ? 3 : 4);
    if (a.olderFolder !== b.olderFolder) return a.olderFolder ? -1 : 1;
    if (a.track !== b.track) return a.track.localeCompare(b.track);
    if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
    const na = parseInt(a.id.slice(1), 10) || 0;
    const nb = parseInt(b.id.slice(1), 10) || 0;
    return na - nb;
  });

  return tasks;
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

/** Loads complete harness snapshot from disk & merges live Herdr sessions (deduped + cross-view locked!). */
export async function loadSnapshot(opts = {}) {
  const force = Boolean(opts.force);
  const info = resolveProjectDir();
  const key = snapshotTargetKey(info);
  const ownerId = opts.owner || "default";

  // Return fresh in-memory snapshot within 3.5s unless forced (prevents burst storms).
  if (!force && lastGoodSnapshot && lastGoodSnapshotKey === key && Date.now() - lastGoodSnapshotAt < 3500) {
    return lastGoodSnapshot;
  }

  // Coalesce concurrent calls in the same JS realm onto a single Promise!
  if (inflightSnapshot && inflightSnapshotKey === key) {
    return inflightSnapshot;
  }

  // Cross-view lease prevents 7 mounted views from firing concurrent remote SSH execs!
  const acquired = force ? true : tryAcquirePollLock(ownerId);
  if (!acquired) {
    return getSharedSnapshot() ?? lastGoodSnapshot;
  }

  inflightSnapshotKey = key;
  inflightSnapshot = (async () => {
    try {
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
      const tasks = reconcileTasksWithState(scanned.tasks ?? [], claims, rawWorkers, conflicts);
      const unreleasedClaims = claims.filter((c) => c && normalizeClaimStatus(c.status) !== "released");
      const state = { ...defaultState(), ...(stateRes.data ?? {}) };
      if (scanned.gitVersion) state.current_version = scanned.gitVersion;

      const snap = {
        info,
        base,
        notes,
        discussions,
        workers: rawWorkers,
        claims,
        unreleasedClaims,
        conflicts,
        state,
        tasks,
        activeFolder: scanned.activeFolder,
        trackers: scanned.trackers,
        deployEnvs: scanned.deployEnvs ?? { hasDev: false, devHint: "", hasProd: false, prodHint: "" },
        scanOffline: Boolean(scanned.scanOffline),
        scanBusy: Boolean(scanned.scanBusy),
        scanError: scanned.scanError ?? null,
        lastScanAt: scanned.lastScanAt ?? null,
        loadedAt: Date.now(),
      };
      if (!snap.scanOffline && !snap.scanBusy) {
        lastGoodSnapshot = snap;
        lastGoodSnapshotKey = key;
        lastGoodSnapshotAt = Date.now();
      }
      if (!snap.scanBusy) {
        publishSnapshot(snap);
      }
      return snap;
    } finally {
      inflightSnapshot = null;
      inflightSnapshotKey = "";
      releasePollLock(ownerId);
    }
  })();

  return inflightSnapshot;
}

function machineOfAddress(addr) {
  if (!addr || typeof addr !== "string") return null;
  const idx = addr.indexOf("/");
  return idx > 0 ? addr.slice(0, idx) : null;
}

function isTerminalAddressLike(value, rawAddr = "") {
  const s = String(value ?? "").trim();
  if (!s) return true;
  if (rawAddr && (s === rawAddr || s === formatTerminalLabel(rawAddr))) return true;
  // Matches raw Herdr terminal addresses like "149.41.209.194/t1f" or "fotola-id/t1j"
  if (/^(?:\d{1,3}(?:\.\d{1,3}){3}|[a-zA-Z0-9._-]+)\/t[a-zA-Z0-9]+$/i.test(s)) return true;
  return false;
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
      (w.current_task ? tasks.find((tk) => tk.id === w.current_task && !claimedTaskIds.has(tk.key || tk.id)) : null) ??
      (w.track && ["A", "B", "C"].includes(w.track)
        ? tasks.find((tk) => tk.track === w.track && (tk.status === "in_progress" || tk.status === "interrupted") && !claimedTaskIds.has(tk.key || tk.id))
        : null);
    if (assignedTask) claimedTaskIds.add(assignedTask.key || assignedTask.id);

    let status = w.status ?? "idle";
    let terminal = w.terminal ?? null;
    let pane = null;
    let liveTitle = w.current_title ?? null;
    let liveWorkingUntracked = false;

    if (matchedAgent) {
      matchedTerminals.add(matchedAgent.address);
      const agentStatus = matchedAgent.status ?? "idle";
      status = agentStatus;
      terminal = matchedAgent.address;
      pane = matchedAgent.pane;
      const isAgentWorking = agentStatus === "working" || agentStatus === "in_progress" || agentStatus === "running";
      if (!isAgentWorking && (String(w.status ?? "").toLowerCase() === "blocked" || (w.current_task && assignedTask?.status === "blocked"))) {
        status = "blocked";
      }
      if (isAgentWorking && (!assignedTask || (assignedTask.status !== "in_progress" && !assignedTask.unreleasedClaim))) {
        liveWorkingUntracked = true;
      }
      const cleanAgentTitle = isTerminalAddressLike(matchedAgent.title, matchedAgent.address) ? "" : matchedAgent.title;
      const fallbackLabel = w.current_title || w.label || matchedAgent.program?.name || "Active session";
      liveTitle = maskMachineIps(assignedTask ? `${assignedTask.id} · ${assignedTask.title}` : (cleanAgentTitle || fallbackLabel));
    } else if (matchedTerm) {
      matchedTerminals.add(matchedTerm.address);
      status = matchedTerm.status ?? "idle";
      terminal = matchedTerm.address;
      const p = livePanes.find((pn) => pn.terminal === matchedTerm.address);
      pane = p?.pane ?? null;
      const cleanTermTitle = isTerminalAddressLike(matchedTerm.title, matchedTerm.address) ? "" : matchedTerm.title;
      liveTitle = maskMachineIps(assignedTask ? `${assignedTask.id} · ${assignedTask.title}` : (cleanTermTitle || w.current_title || w.label || "Active terminal"));
    } else if (assignedTask) {
      status = assignedTask.status === "in_progress" ? "working" : (assignedTask.status === "blocked" || assignedTask.status === "interrupted" ? "blocked" : "idle");
      liveTitle = maskMachineIps(`${assignedTask.id} · ${assignedTask.title}`);
    } else {
      status = "idle";
      terminal = null;
    }

    return {
      ...w,
      status,
      terminal,
      displayTerminal: formatTerminalLabel(terminal),
      pane,
      machine: activeMachine,
      liveTitle,
      liveWorkingUntracked,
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
    const displaySub = `${a.space_name || "workspace"} · ${formatTerminalLabel(a.address)}`;
    merged.push({
      id: `live-${a.address}`,
      name: maskMachineIps(displayName),
      role: "session",
      track: "live",
      label: displaySub,
      status: a.status ?? "idle",
      terminal: a.address,
      displayTerminal: formatTerminalLabel(a.address),
      pane: a.pane,
      machine: am,
      liveTitle: maskMachineIps(a.title || a.program?.name || "Active agent session"),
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
    const active = list.filter((x) => x.status !== "removed");
    if (active.length === 0) return snapshot?.scanOffline ? "blocked" : (fallback ?? "idle");
    if (active.some((x) => x.status === "blocked" || x.status === "interrupted")) return "blocked";
    if (active.some((x) => x.status === "in_progress")) return "working";
    if (active.every((x) => x.status === "completed")) return snapshot?.scanOffline ? "blocked" : "done";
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

  const unreleasedClaims = snapshot?.unreleasedClaims ?? [];
  const activeTasks = tasks.filter((t) => t.status !== "removed");
  const allDone = !snapshot?.scanOffline && activeTasks.length > 0 && activeTasks.every((t) => t.status === "completed") && unreleasedClaims.length === 0;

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
