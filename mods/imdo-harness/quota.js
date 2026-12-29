import { exec, shared, setShared, checking } from "herdr";

const SHARED_KEY = "imdo.quota";
const MODELS_KEY = "imdo.models";
const MODEL_CFG_KEY = "imdo.modelConfig";

let inFlight = false;
let modelsInFlight = false;

export const FALLBACK_MODELS = [
  { id: "gemini-helium-xhigh", label: "Gemini Helium (XHigh)" },
  { id: "gemini-helium-high", label: "Gemini Helium (High)" },
  { id: "gemini-helium-medium", label: "Gemini Helium (Medium)" },
  { id: "gemini-helium-low", label: "Gemini Helium (Low)" },
  { id: "gemini-4-hydrogen-xhigh", label: "Gemini Hydrogen (XHigh)" },
  { id: "gemini-4-hydrogen-high", label: "Gemini Hydrogen (High)" },
  { id: "gemini-4-hydrogen-medium", label: "Gemini Hydrogen (Medium)" },
  { id: "gemini-4-hydrogen-low", label: "Gemini Hydrogen (Low)" },
];

export const DEFAULT_MODEL_CONFIG = {
  default: "gemini-helium-high",
  discuss: "gemini-helium-high",
  A: "gemini-helium-medium",
  B: "gemini-helium-high",
  C: "gemini-4-hydrogen-medium",
  deploy: "gemini-4-hydrogen-low",
};

export function getQuota() {
  const q = shared(SHARED_KEY);
  return q && typeof q === "object"
    ? q
    : { loading: false, error: null, updatedAt: null, buckets: [], groupName: "Gemini Models", accountEmail: null };
}

export function getAvailableModels() {
  const list = shared(MODELS_KEY);
  return Array.isArray(list) && list.length > 0 ? list : FALLBACK_MODELS;
}

export function getModelConfig() {
  const cfg = shared(MODEL_CFG_KEY);
  return { ...DEFAULT_MODEL_CONFIG, ...(cfg && typeof cfg === "object" ? cfg : {}) };
}

export function setModelForScope(scope, modelId) {
  const cur = getModelConfig();
  if (scope === "default") {
    setShared(MODEL_CFG_KEY, { ...cur, default: modelId });
  } else {
    setShared(MODEL_CFG_KEY, { ...cur, [scope]: modelId });
  }
}

export function resolveModelForTrack(track) {
  const cfg = getModelConfig();
  if (track && cfg[track]) return cfg[track];
  return cfg.default || "gemini-helium-high";
}

export function shortModelLabel(modelId) {
  const list = getAvailableModels();
  const found = list.find((m) => m.id === modelId);
  const full = found?.label ?? modelId ?? "Auto";
  return full
    .replace(/^Gemini\s+/i, "")
    .replace(/\(XHigh\)/i, "XHi")
    .replace(/\(High\)/i, "Hi")
    .replace(/\(Medium\)/i, "Med")
    .replace(/\(Low\)/i, "Lo")
    .trim();
}

async function detectAccountEmail() {
  try {
    const res = await exec(
      "bash",
      [
        "-c",
        `
        for f in "$HOME/.gemini/antigravity-cli/cli.log" $(ls -1t "$HOME/.gemini/antigravity-cli/log"/cli-*.log 2>/dev/null | head -n 5); do
          [ -f "$f" ] || continue
          em=$(grep -oE 'email=[^, ]+' "$f" 2>/dev/null | tail -n 1 | cut -d= -f2 || true)
          if [ -n "$em" ]; then
            echo "$em"
            exit 0
          fi
        done
        `,
      ],
      { timeout: 4000 }
    );
    const email = (res.stdout ?? "").trim();
    return email || null;
  } catch {
    return null;
  }
}

function parseUsageJson(raw) {
  const parsed = JSON.parse(raw);
  const groups = parsed?.command?.data?.groups ?? [];
  const primary = groups[0] ?? null;
  const buckets = [];
  for (const g of groups) {
    for (const b of g.buckets ?? []) {
      const frac = typeof b.remaining_fraction === "number" ? b.remaining_fraction : null;
      const pct = frac !== null ? Math.round(frac * 1000) / 10 : null;
      buckets.push({
        id: b.id ?? b.window ?? b.name,
        group: g.name ?? "Models",
        name: b.name ?? b.window ?? "Limit",
        window: b.window ?? "",
        pct,
        remainingFraction: frac,
        resetTime: b.reset_time ?? null,
        description: b.description ?? "",
      });
    }
  }
  return {
    groupName: primary?.name ?? "Gemini Models",
    groupDesc: primary?.description ?? "",
    buckets,
    error: null,
    loading: false,
    updatedAt: new Date().toISOString(),
  };
}

export async function refreshModels() {
  if (checking() || modelsInFlight) return getAvailableModels();
  modelsInFlight = true;
  try {
    const res = await exec("agy", ["models"], { timeout: 15000 });
    const lines = (res.stdout ?? "").split("\n");
    const parsed = [];
    for (const ln of lines) {
      const clean = ln.replace(/\r/g, "").replace(/^[^\x20-\x7E]+/, "").trim();
      const m = clean.match(/^([a-z0-9][a-z0-9._-]+)\s{2,}(.+)$/i);
      if (m) parsed.push({ id: m[1].trim(), label: m[2].trim() });
    }
    if (parsed.length > 0) {
      setShared(MODELS_KEY, parsed);
      return parsed;
    }
    return getAvailableModels();
  } catch {
    return getAvailableModels();
  } finally {
    modelsInFlight = false;
  }
}

export async function refreshQuota({ force = false } = {}) {
  if (checking() || inFlight) return getQuota();
  const current = getQuota();
  if (!force && current.updatedAt && Date.now() - Date.parse(current.updatedAt) < 25000) {
    return current;
  }
  inFlight = true;
  setShared(SHARED_KEY, { ...current, loading: true, error: null });
  try {
    const [res, accountEmail] = await Promise.all([
      exec("agy", ["usage", "--json"], { timeout: 20000 }),
      detectAccountEmail(),
    ]);
    const text = (res.stdout ?? "").trim();
    const jsonStart = text.indexOf("{");
    if (jsonStart >= 0) {
      const data = { ...parseUsageJson(text.slice(jsonStart)), accountEmail: accountEmail ?? current.accountEmail ?? null };
      setShared(SHARED_KEY, data);
      return data;
    }
    const err = (res.stderr ?? text ?? "Empty quota output").trim().slice(0, 140);
    const next = {
      ...current,
      accountEmail: accountEmail ?? current.accountEmail ?? null,
      loading: false,
      error: err || "No data",
      updatedAt: new Date().toISOString(),
    };
    setShared(SHARED_KEY, next);
    return next;
  } catch (e) {
    const next = {
      ...current,
      loading: false,
      error: String(e?.message ?? e).slice(0, 140),
      updatedAt: new Date().toISOString(),
    };
    setShared(SHARED_KEY, next);
    return next;
  } finally {
    inFlight = false;
  }
}
