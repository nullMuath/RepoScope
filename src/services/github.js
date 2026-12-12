/**
 * Every GitHub call lives here.
 * - Metadata, branches and trees go through api.github.com (60/hr anonymous, 5000/hr with a token).
 * - File contents and public READMEs come from raw.githubusercontent.com (not counted against the API limit).
 * - Results are cached in memory + localStorage with ETag revalidation (304s cost 0 quota) and
 *   stale-on-rate-limit fallback so revisiting repos never burns quota or breaks.
 * - Public repos only, and nothing here ever writes to GitHub: every request is a GET.
 */
import { AppError } from './errors';

const API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';

const STORAGE_PREFIX = 'rs_gh_v1:';
const MUTABLE_TTL_MS = 15 * 60 * 1000;      // 15 min for repo meta, branch head, languages, branches
const IMMUTABLE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hr for SHA-pinned trees
const MAX_STORED_CHARS = 450_000;           // skip persisting giant trees (>450 KB) to protect localStorage quota

// The GitHub token lives in session storage: it is gone when the tab closes or the user signs out.
const TOKEN_KEY = 'rs_gh_token';
let token = null;
try { token = sessionStorage.getItem(TOKEN_KEY); } catch { /* storage unavailable: memory only */ }

export const hasGitHubToken = () => Boolean(token);
export function saveGitHubToken(t) {
  if ((t || null) === token) return;
  token = t || null;
  try {
    if (token) sessionStorage.setItem(TOKEN_KEY, token); else sessionStorage.removeItem(TOKEN_KEY);
  } catch { /* storage unavailable: memory only */ }
  cache.clear(); // answers depend on what the token can see
}

/* ---------- server-side GitHub proxy (Vite dev middleware or Vercel serverless /api/github) ---------- */
let proxyStatus = { at: 0, configured: false };
async function isProxyReady() {
  if (token) return false; // signed-in GitHub users use their own 5,000 req/hr token directly
  const now = Date.now();
  const ttl = import.meta.env.DEV ? 5000 : 60_000;
  if (now - proxyStatus.at < ttl) return proxyStatus.configured;
  try {
    const res = await fetch('/api/github/status');
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      const data = await res.json();
      proxyStatus = { at: now, configured: Boolean(data?.configured) };
      return proxyStatus.configured;
    }
  } catch { /* fall back to direct api.github.com */ }
  proxyStatus = { at: now, configured: false };
  return false;
}

/* ---------- persistent localStorage cache (ETag + TTL + stale fallback) ---------- */
function readStored(key) {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && 'data' in parsed) return parsed;
  } catch { /* ignore storage errors */ }
  return null;
}

function evictOldestStored(count = 8) {
  try {
    const entries = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k?.startsWith(STORAGE_PREFIX)) continue;
      try {
        const parsed = JSON.parse(localStorage.getItem(k) || '{}');
        entries.push({ k, at: parsed?.at || 0 });
      } catch {
        entries.push({ k, at: 0 });
      }
    }
    entries.sort((a, b) => a.at - b.at);
    for (const e of entries.slice(0, count)) localStorage.removeItem(e.k);
  } catch { /* ignore */ }
}

function writeStored(key, data, etag = null) {
  try {
    const payload = JSON.stringify({ at: Date.now(), etag, data });
    if (payload.length > MAX_STORED_CHARS) return;
    try {
      localStorage.setItem(STORAGE_PREFIX + key, payload);
    } catch {
      evictOldestStored(12);
      try { localStorage.setItem(STORAGE_PREFIX + key, payload); } catch { /* give up */ }
    }
  } catch { /* ignore */ }
}

/* ---------- rate limit, observable by the UI ---------- */
let rate = { remaining: null, limit: null, resetAt: null };
const rateListeners = new Set();
export const getRateLimit = () => rate;
export function onRateLimit(fn) { rateListeners.add(fn); return () => rateListeners.delete(fn); }
function readRate(res) {
  const remaining = res.headers.get('x-ratelimit-remaining');
  if (remaining == null) return;
  rate = {
    remaining: +remaining,
    limit: +res.headers.get('x-ratelimit-limit'),
    resetAt: new Date(+res.headers.get('x-ratelimit-reset') * 1000),
  };
  rateListeners.forEach((fn) => fn(rate));
}

/* ---------- tiny LRU cache ---------- */
const cache = new Map();
const CACHE_MAX = 400;
function remember(key, value) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return value;
}
/**
 * Shared, de-duplicated request. The underlying fetch is never aborted (another caller may be waiting on it);
 * the caller's signal only stops *that caller* from waiting.
 */
function cached(key, fn, signal) {
  let p = cache.get(key);
  if (p) remember(key, p);
  else {
    p = fn();
    remember(key, p);
    p.catch(() => cache.delete(key));
  }
  return withSignal(p, signal);
}
function withSignal(p, signal) {
  if (!signal) return p;
  const aborted = () => new DOMException('Aborted', 'AbortError');
  if (signal.aborted) return Promise.reject(aborted());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(aborted());
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(
      (v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
      (e) => { signal.removeEventListener('abort', onAbort); reject(e); },
    );
  });
}

/* ---------- core request ---------- */
async function api(path, { signal, accept = 'application/vnd.github+json', raw = false, cacheKey = null, ttlMs = MUTABLE_TTL_MS } = {}) {
  const stored = !raw && cacheKey ? readStored(cacheKey) : null;
  if (stored && Date.now() - stored.at < ttlMs) {
    return stored.data;
  }

  const useProxy = await isProxyReady();
  const baseUrl = useProxy ? '/api/github' : API;
  const headers = {
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(stored?.etag ? { 'If-None-Match': stored.etag } : {}),
  };

  let res;
  try {
    res = await fetch(baseUrl + path, { signal, headers });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    if (stored) return stored.data;
    throw new AppError('network', 'Network error. Check your connection and try again.');
  }
  readRate(res);

  // 304 Not Modified costs 0 GitHub rate-limit points
  if (res.status === 304 && stored) {
    writeStored(cacheKey, stored.data, stored.etag);
    return stored.data;
  }

  if (res.ok) {
    if (raw) return res;
    const data = await res.json();
    if (cacheKey) writeStored(cacheKey, data, res.headers.get('etag'));
    return data;
  }

  if (res.status === 404) throw new AppError('not_found', "Can't find that. Is the repo private or misspelled?");
  if (res.status === 401) throw new AppError('unauthorized', 'Your GitHub session expired. Sign in again.');
  if (res.status === 403 || res.status === 429) {
    if (stored) return stored.data; // serve stale cache instead of failing on rate limit
    if (res.headers.get('x-ratelimit-remaining') === '0' || res.status === 429) {
      throw new AppError('rate_limit', 'GitHub rate limit reached.', { resetAt: rate.resetAt });
    }
    throw new AppError('forbidden', 'GitHub refused that request.');
  }
  if (stored) return stored.data;
  throw new AppError('unknown', `GitHub error ${res.status}.`);
}

const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const repoPath = (owner, name) => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

/* ---------- endpoints ---------- */

/** Repo metadata: description, stars, default branch, size... Private repos are refused here, so nothing else loads. */
export const getRepo = (owner, name, opts) => {
  const key = `repo:${owner.toLowerCase()}/${name.toLowerCase()}`;
  return cached(key, async () => {
    const repo = await api(repoPath(owner, name), { cacheKey: key, ttlMs: MUTABLE_TTL_MS });
    if (repo.private) throw new AppError('not_found', 'RepoScope only opens public repos.');
    return repo;
  }, opts?.signal);
};

/** Branch head: returns { commitSha, treeSha, date, message }. */
export async function getBranch(owner, name, branch, opts) {
  const key = `branch:${owner.toLowerCase()}/${name.toLowerCase()}@${branch}`;
  const b = await cached(key, () => api(`${repoPath(owner, name)}/branches/${enc(branch)}`, { cacheKey: key, ttlMs: MUTABLE_TTL_MS }), opts?.signal);
  return {
    name: b.name,
    commitSha: b.commit.sha,
    treeSha: b.commit.commit.tree.sha,
    date: b.commit.commit.committer?.date,
    message: b.commit.commit.message,
  };
}

/** Up to 100 branches (enough for a picker; bigger repos can type the name). */
export const listBranches = (owner, name, opts) => {
  const key = `branches:${owner.toLowerCase()}/${name.toLowerCase()}`;
  return cached(key, () => api(`${repoPath(owner, name)}/branches?per_page=100`, { cacheKey: key, ttlMs: MUTABLE_TTL_MS }), opts?.signal);
};

/** Languages in bytes: { JavaScript: 12345, CSS: 678 } */
export const getLanguages = (owner, name, opts) => {
  const key = `langs:${owner.toLowerCase()}/${name.toLowerCase()}`;
  return cached(key, () => api(`${repoPath(owner, name)}/languages`, { cacheKey: key, ttlMs: MUTABLE_TTL_MS }), opts?.signal);
};

/**
 * A git tree. With recursive=true GitHub returns up to ~100k entries / 7 MB and sets `truncated`
 * when the repo is bigger. Callers then fall back to loading one folder at a time (recursive=false).
 * Trees are immutable per SHA, so the cache never goes stale.
 */
export const getTree = (owner, name, treeSha, recursive, opts) => {
  const key = `tree:${owner.toLowerCase()}/${name.toLowerCase()}:${treeSha}:${recursive ? 'r' : '1'}`;
  return cached(key, () =>
    api(`${repoPath(owner, name)}/git/trees/${treeSha}${recursive ? '?recursive=1' : ''}`, { cacheKey: key, ttlMs: IMMUTABLE_TTL_MS }), opts?.signal);
};

/* ---------- commit history (used by the graph timeline) ---------- */

/** One page (100) of commits reachable from a SHA, newest first, plus how many pages there are. */
export async function getCommitsPage(owner, name, sha, page = 1, { signal } = {}) {
  const res = await api(`${repoPath(owner, name)}/commits?sha=${sha}&per_page=100&page=${page}`, { signal, raw: true });
  const last = /[?&]page=(\d+)[^>]*>;\s*rel="last"/.exec(res.headers.get('link') || '');
  const list = await res.json();
  return {
    lastPage: last ? +last[1] : null,
    commits: list.map((c) => ({
      sha: c.sha,
      tree: c.commit.tree.sha,
      parents: c.parents.map((p) => p.sha),
      date: c.commit.committer?.date || c.commit.author?.date,
      message: c.commit.message || '',
      who: c.author?.login || c.commit.author?.name || 'unknown',
    })),
  };
}

/** The last commit that touched a path. For a deleted file that is the commit that removed it. */
export const getLastCommitOf = (owner, name, sha, path, opts) =>
  cached(`last:${owner}/${name}@${sha}:${path}`, async () => {
    const [c] = await api(`${repoPath(owner, name)}/commits?sha=${sha}&path=${encodeURIComponent(path)}&per_page=1`);
    return c ? { sha: c.sha, date: c.commit.committer?.date, title: c.commit.message.split('\n', 1)[0], who: c.author?.login || c.commit.author?.name } : null;
  }, opts?.signal);

/** Full file list of a tree as [path, blobSha] pairs. Not persisted: a timeline reads a lot of these. */
export async function getTreeFiles(owner, name, treeSha, { signal } = {}) {
  const t = await api(`${repoPath(owner, name)}/git/trees/${treeSha}?recursive=1`, { signal });
  return { truncated: Boolean(t.truncated), files: t.tree.filter((e) => e.type === 'blob').map((e) => [e.path, e.sha]) };
}

/** Where a branch left `baseSha` and how many commits it has of its own (page 2 skips the heavy file diffs). */
export async function getForkPoint(owner, name, baseSha, headSha, { signal } = {}) {
  const c = await api(`${repoPath(owner, name)}/compare/${baseSha}...${headSha}?per_page=1&page=2`, { signal });
  return { sha: c.merge_base_commit.sha, date: c.merge_base_commit.commit.committer?.date, ahead: c.ahead_by };
}

const historyKey = (owner, name, sha) => `hist1:${owner.toLowerCase()}/${name.toLowerCase()}@${sha}`;
/** Finished timelines are pinned to a commit, so they never go stale. */
export const readStoredHistory = (owner, name, sha) => readStored(historyKey(owner, name, sha))?.data || null;
export const storeHistory = (owner, name, sha, data) => writeStored(historyKey(owner, name, sha), data);

const README_CANDIDATES = ['README.md', 'readme.md', 'Readme.md', 'README.MD', 'README.mdx', 'README.txt', 'README'];

/** README as text, or null if the repo has none. Fetches via raw.githubusercontent.com first (0 API quota). */
export async function getReadme(owner, name, ref, opts) {
  const key = `readme:${owner.toLowerCase()}/${name.toLowerCase()}@${ref}`;
  return cached(key, async () => {
    for (const file of README_CANDIDATES) {
      try {
        const res = await fetch(`${RAW}/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${encodeURIComponent(ref)}/${file}`, { signal: opts?.signal });
        if (res.ok) return await res.text();
      } catch (e) {
        if (e.name === 'AbortError') throw e;
      }
    }
    // Fallback to GitHub API only if none of the standard filenames matched (e.g. README.rst or private repo)
    try {
      const r = await api(`${repoPath(owner, name)}/readme?ref=${encodeURIComponent(ref)}`, {
        accept: 'application/vnd.github.raw',
        raw: true,
        signal: opts?.signal,
      });
      return await r.text();
    } catch (e) {
      if (e.kind === 'not_found' || e.kind === 'rate_limit') return null;
      throw e;
    }
  }, opts?.signal);
}

export const MAX_PREVIEW_BYTES = 1024 * 1024; // 1 MB: anything bigger is offered as a GitHub link instead

/**
 * File text at a commit. Public repos read from raw.githubusercontent.com (no API quota);
 * private repos go through the contents API with the user's token.
 * Returns { text } or { binary: true } or { tooLarge: true }.
 */
export async function getFileText(owner, name, commitSha, path, { size, isPrivate, signal } = {}) {
  if (size != null && size > MAX_PREVIEW_BYTES) return { tooLarge: true };
  return cached(`file:${owner}/${name}@${commitSha}:${path}`, async () => {
    let res;
    if (isPrivate) {
      res = await api(`${repoPath(owner, name)}/contents/${enc(path)}?ref=${commitSha}`, { accept: 'application/vnd.github.raw', raw: true });
    } else {
      try {
        res = await fetch(`${RAW}/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${commitSha}/${enc(path)}`);
      } catch (e) {
        if (e.name === 'AbortError') throw e;
        throw new AppError('network', 'Could not load the file. Check your connection.');
      }
      if (!res.ok) throw new AppError(res.status === 404 ? 'not_found' : 'unknown', `Could not load the file (${res.status}).`);
    }
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_PREVIEW_BYTES) return { tooLarge: true };
    const bytes = new Uint8Array(buf, 0, Math.min(buf.byteLength, 8000));
    if (bytes.includes(0)) return { binary: true };
    return { text: new TextDecoder('utf-8').decode(buf) };
  }, signal);
}

/** Signed-in user's own recently updated public repos (requires GitHub OAuth token). */
export const listUserRepos = ({ perPage = 8, signal } = {}) => {
  if (!token) return Promise.resolve([]);
  return cached(`user:repos:${perPage}`, () => api(`/user/repos?sort=updated&per_page=${perPage}&visibility=public&affiliation=owner,collaborator`), signal);
};

/** Anyone's public repos, most recently updated first. */
export const listReposOf = (login, { signal } = {}) =>
  cached(`repos-of:${login.toLowerCase()}`, () => api(`/users/${encodeURIComponent(login)}/repos?sort=updated&per_page=100`), signal);

/** Direct raw.githubusercontent.com URL for public files (used for image previews & README assets). */
export const rawUrl = (owner, name, ref, path) =>
  `${RAW}/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${encodeURIComponent(ref)}/${enc(path)}`;

/** Official GitHub OpenGraph preview image (serves custom repo social banner when set). */
export const repoPreviewUrl = (owner, name) =>
  `https://opengraph.githubassets.com/1/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

/** Link to view a path on github.com */
export const githubUrl = (owner, name, ref, path = '', isDir = false) =>
  `https://github.com/${owner}/${name}${path ? `/${isDir ? 'tree' : 'blob'}/${ref}/${enc(path)}` : ''}`;

/* ---------- Explore: trending & popular repo search ---------- */
const EXPLORE_TTL_MS = 10 * 60 * 1000; // 10 minutes in sessionStorage

function isoDateDaysAgo(days) {
  const d = new Date(Date.now() - days * 86400 * 1000);
  return d.toISOString().slice(0, 10);
}

/** New repos with bought stars are often malware bait: thousands of stars but no forks, or a "cracked" download. */
function looksFake(r) {
  if (r.stargazers_count >= 300 && r.forks_count < r.stargazers_count / 200) return true;
  return [r.name, ...(r.topics || [])].some((t) => /\b(crack(ed)?|patched|keygen|cheats?|aimbot|activator|free-download)\b/i.test(t));
}

/**
 * Search popular & trending GitHub repositories by timeframe, category/language, sort, and query.
 * Cached in both memory and sessionStorage (10 min) to keep Explore fast and rate-limit friendly.
 */
export async function searchTrendingRepos({
  timeframe = 'week',   // '24h' | 'week' | 'year' | 'all'
  filter = 'All',       // 'All' | language name | 'AI & LLM' | 'Web & UI'
  sort = 'trending',    // 'trending' | 'stars' | 'forks'
  query = '',
  perPage = 24,
  signal,
} = {}) {
  const parts = ['is:public'];
  const cleanQ = query.trim();
  if (cleanQ) parts.push(cleanQ);

  if (timeframe === '24h') {
    // 2-day floor ensures fresh breakout repos even right after UTC midnight
    parts.push(`created:>=${isoDateDaysAgo(2)}`);
  } else if (timeframe === 'week') {
    parts.push(`created:>=${isoDateDaysAgo(7)}`);
  } else if (timeframe === 'year') {
    parts.push(`created:>=${isoDateDaysAgo(365)}`);
  } else if (!cleanQ) {
    parts.push('stars:>25000');
  }

  if (filter === 'AI & LLM') {
    parts.push('topic:ai');
  } else if (filter === 'Web & UI') {
    parts.push('topic:react');
  } else if (filter && filter !== 'All') {
    parts.push(`language:"${filter}"`);
  }

  const q = parts.length > 1 ? parts.join(' ') : 'is:public stars:>10000';
  const apiSort = sort === 'forks' ? 'forks' : 'stars';
  const cacheKey = `explore:v2:${timeframe}:${filter}:${sort}:${cleanQ.toLowerCase()}`;

  // Check sessionStorage cache first (survives page navigations without extra API hits)
  try {
    const raw = sessionStorage.getItem(cacheKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Date.now() - parsed.at < EXPLORE_TTL_MS && Array.isArray(parsed.items)) {
        return parsed.items;
      }
    }
  } catch { /* ignore storage errors */ }

  const data = await cached(
    cacheKey,
    () => api(`/search/repositories?q=${encodeURIComponent(q)}&sort=${apiSort}&order=desc&per_page=${perPage}`, {
      cacheKey,
      ttlMs: EXPLORE_TTL_MS,
    }),
    signal,
  );

  const now = Date.now();
  const items = (data?.items || []).filter((r) => !looksFake(r)).map((r) => {
    const ageDays = Math.max(0.5, (now - new Date(r.created_at).getTime()) / 86400000);
    const starsPerDay = r.stargazers_count / ageDays;
    return {
      id: r.id,
      owner: r.owner?.login || '',
      ownerAvatar: r.owner?.avatar_url || '',
      name: r.name,
      fullName: r.full_name,
      description: r.description || '',
      language: r.language || null,
      stars: r.stargazers_count || 0,
      forks: r.forks_count || 0,
      openIssues: r.open_issues_count || 0,
      topics: Array.isArray(r.topics) ? r.topics.slice(0, 4) : [],
      createdAt: r.created_at,
      pushedAt: r.pushed_at,
      homepage: r.homepage || '',
      htmlUrl: r.html_url,
      starsPerDay,
      ageDays,
    };
  });

  // For 'trending' sort on shorter windows, rank by breakout velocity (stars/day) boosted by recency
  if (sort === 'trending' && (timeframe === '24h' || timeframe === 'week')) {
    items.sort((a, b) => b.starsPerDay - a.starsPerDay || b.stars - a.stars);
  }

  try {
    sessionStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), items }));
  } catch { /* ignore quota errors */ }

  return items;
}

/**
 * Repository search for pickers and "similar repos" suggestions.
 * Returns compact items; cached 10 min so typing the same prefix twice costs nothing.
 */
export async function searchRepos(query, { perPage = 6, sort, signal } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  const params = new URLSearchParams({ q: `${q} is:public`, per_page: String(perPage) });
  if (sort) { params.set('sort', sort); params.set('order', 'desc'); }
  const cacheKey = `search:v1:${q.toLowerCase()}:${perPage}:${sort || ''}`;
  const data = await cached(
    cacheKey,
    () => api(`/search/repositories?${params}`, { cacheKey, ttlMs: EXPLORE_TTL_MS }),
    signal,
  );
  return (data?.items || []).map((r) => ({
    owner: r.owner?.login || '',
    name: r.name,
    fullName: r.full_name,
    avatar: r.owner?.avatar_url || '',
    description: r.description || '',
    language: r.language || null,
    stars: r.stargazers_count || 0,
  }));
}
