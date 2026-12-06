/**
 * Every GitHub call lives here.
 * - Metadata, branches and trees go through api.github.com (rate limited: 60/hr anonymous, 5000/hr with a token).
 * - File contents come from raw.githubusercontent.com for public repos (not counted against the API limit).
 * - Results are cached in memory, keyed by immutable SHAs where possible, so revisiting a folder or file is free.
 */
import { AppError } from './errors';

const API = 'https://api.github.com';
const RAW = 'https://raw.githubusercontent.com';

let token = null;
/** Set by AuthContext after GitHub sign-in. */
export function setGitHubToken(t) { token = t || null; }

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
async function api(path, { signal, accept = 'application/vnd.github+json', raw = false } = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      signal,
      headers: { Accept: accept, 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    throw new AppError('network', 'Network error. Check your connection and try again.');
  }
  readRate(res);
  if (res.ok) return raw ? res : res.json();

  if (res.status === 404) throw new AppError('not_found', "Can't find that. Is the repo private or misspelled?");
  if (res.status === 401) throw new AppError('unauthorized', 'Your GitHub session expired. Sign in again.');
  if (res.status === 403 || res.status === 429) {
    if (res.headers.get('x-ratelimit-remaining') === '0' || res.status === 429) {
      throw new AppError('rate_limit', 'GitHub rate limit reached.', { resetAt: rate.resetAt });
    }
    throw new AppError('forbidden', 'GitHub refused that request.');
  }
  throw new AppError('unknown', `GitHub error ${res.status}.`);
}

const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const repoPath = (owner, name) => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;

/* ---------- endpoints ---------- */

/** Repo metadata: description, stars, default branch, size, private flag... */
export const getRepo = (owner, name, opts) =>
  cached(`repo:${owner}/${name}`, () => api(repoPath(owner, name)), opts?.signal);

/** Branch head: returns { commitSha, treeSha, date, message }. */
export async function getBranch(owner, name, branch, opts) {
  const b = await cached(`branch:${owner}/${name}@${branch}`, () => api(`${repoPath(owner, name)}/branches/${enc(branch)}`), opts?.signal);
  return {
    name: b.name,
    commitSha: b.commit.sha,
    treeSha: b.commit.commit.tree.sha,
    date: b.commit.commit.committer?.date,
    message: b.commit.commit.message,
  };
}

/** Up to 100 branches (enough for a picker; bigger repos can type the name). */
export const listBranches = (owner, name, opts) =>
  cached(`branches:${owner}/${name}`, () => api(`${repoPath(owner, name)}/branches?per_page=100`), opts?.signal);

/** Languages in bytes: { JavaScript: 12345, CSS: 678 } */
export const getLanguages = (owner, name, opts) =>
  cached(`langs:${owner}/${name}`, () => api(`${repoPath(owner, name)}/languages`), opts?.signal);

/**
 * A git tree. With recursive=true GitHub returns up to ~100k entries / 7 MB and sets `truncated`
 * when the repo is bigger. Callers then fall back to loading one folder at a time (recursive=false).
 * Trees are immutable per SHA, so the cache never goes stale.
 */
export const getTree = (owner, name, treeSha, recursive, opts) =>
  cached(`tree:${owner}/${name}:${treeSha}:${recursive ? 'r' : '1'}`, () =>
    api(`${repoPath(owner, name)}/git/trees/${treeSha}${recursive ? '?recursive=1' : ''}`), opts?.signal);

/** README as text, or null if the repo has none. */
export async function getReadme(owner, name, ref, opts) {
  try {
    const res = await cached(`readme:${owner}/${name}@${ref}`, () =>
      api(`${repoPath(owner, name)}/readme?ref=${encodeURIComponent(ref)}`, { accept: 'application/vnd.github.raw', raw: true }).then((r) => r.text()), opts?.signal);
    return res;
  } catch (e) {
    if (e.kind === 'not_found') return null;
    throw e;
  }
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

/** Signed-in user's own recently updated GitHub repos (requires GitHub OAuth token). */
export const listUserRepos = (opts) => {
  if (!token) return Promise.resolve([]);
  return cached('user:repos', () => api('/user/repos?sort=updated&per_page=8&affiliation=owner,collaborator'), opts?.signal);
};

/** Direct raw.githubusercontent.com URL for public files (used for image previews & README assets). */
export const rawUrl = (owner, name, ref, path) =>
  `${RAW}/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/${encodeURIComponent(ref)}/${enc(path)}`;

/** Link to view a path on github.com */
export const githubUrl = (owner, name, ref, path = '', isDir = false) =>
  `https://github.com/${owner}/${name}${path ? `/${isDir ? 'tree' : 'blob'}/${ref}/${enc(path)}` : ''}`;
