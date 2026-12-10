/**
 * Persistent client-side cache + in-flight deduplication for AI outputs
 * (whole-repo overview summaries and guided tours).
 *
 * Keyed by (kind, owner, name, commitSha) so revisiting a repo from Library,
 * reloading the page, switching tabs, or React StrictMode double-mounts never
 * re-request the same AI overview or guided tour.
 */

const STORAGE_PREFIX = 'rs_ai_v1:';
const TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days (pinned to immutable commitSha)
const MAX_STORED_ENTRIES = 120;

const memCache = new Map();
const inFlight = new Map();

export function aiCacheKey(kind, owner, name, commitSha) {
  return `${kind}:${String(owner || '').toLowerCase()}/${String(name || '').toLowerCase()}@${String(commitSha || '')}`;
}

function evictOldest(keep = MAX_STORED_ENTRIES - 10) {
  try {
    const entries = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(STORAGE_PREFIX)) continue;
      let at = 0;
      try {
        at = JSON.parse(localStorage.getItem(k) || '{}')?.at || 0;
      } catch { /* ignore */ }
      entries.push({ k, at });
    }
    if (entries.length <= keep) return;
    entries.sort((a, b) => a.at - b.at);
    for (const e of entries.slice(0, entries.length - keep)) {
      localStorage.removeItem(e.k);
    }
  } catch { /* ignore storage errors */ }
}

/** Synchronously read a cached AI result from memory or localStorage. */
export function readAiCache(kind, owner, name, commitSha) {
  if (!owner || !name || !commitSha) return null;
  const key = aiCacheKey(kind, owner, name, commitSha);
  if (memCache.has(key)) return memCache.get(key);

  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !('data' in parsed)) return null;
    if (Date.now() - (parsed.at || 0) > TTL_MS) {
      localStorage.removeItem(STORAGE_PREFIX + key);
      return null;
    }
    memCache.set(key, parsed.data);
    return parsed.data;
  } catch {
    return null;
  }
}

/** Store an AI result in memory and (unless demoPreview) in localStorage. */
export function writeAiCache(kind, owner, name, commitSha, data) {
  if (!owner || !name || !commitSha || !data) return;
  const key = aiCacheKey(kind, owner, name, commitSha);
  memCache.set(key, data);

  // Keep demo previews in memory only so signing in later gets real AI output.
  if (data.demoPreview) return;

  try {
    const payload = JSON.stringify({ at: Date.now(), data });
    try {
      localStorage.setItem(STORAGE_PREFIX + key, payload);
    } catch {
      evictOldest();
      try {
        localStorage.setItem(STORAGE_PREFIX + key, payload);
      } catch { /* give up on quota */ }
    }
  } catch { /* ignore storage errors */ }
}

/** Share one in-flight promise for identical concurrent requests (e.g. StrictMode / double-click). */
export function dedupeAi(key, fn) {
  const existing = inFlight.get(key);
  if (existing) return existing;
  const p = Promise.resolve()
    .then(fn)
    .finally(() => {
      if (inFlight.get(key) === p) inFlight.delete(key);
    });
  inFlight.set(key, p);
  return p;
}
