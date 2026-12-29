import { exec, shared, setShared, checking } from "herdr";

const SHARED_KEY = "imdo.quota";
let inFlight = false;

export function getQuota() {
  const q = shared(SHARED_KEY);
  return q && typeof q === "object" ? q : { loading: false, error: null, updatedAt: null, buckets: [], groupName: "Gemini Models" };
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

export async function refreshQuota({ force = false } = {}) {
  if (checking() || inFlight) return getQuota();
  const current = getQuota();
  if (!force && current.updatedAt && Date.now() - Date.parse(current.updatedAt) < 25000) {
    return current;
  }
  inFlight = true;
  setShared(SHARED_KEY, { ...current, loading: true, error: null });
  try {
    const res = await exec("agy", ["usage", "--json"], { timeout: 20000 });
    const text = (res.stdout ?? "").trim();
    const jsonStart = text.indexOf("{");
    if (jsonStart >= 0) {
      const data = parseUsageJson(text.slice(jsonStart));
      setShared(SHARED_KEY, data);
      return data;
    }
    const err = (res.stderr ?? text ?? "Empty quota output").trim().slice(0, 140);
    const next = { ...current, loading: false, error: err || "No data", updatedAt: new Date().toISOString() };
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
