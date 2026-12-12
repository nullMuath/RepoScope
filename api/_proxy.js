/**
 * Read-only GitHub proxy shared by the Vercel function and the local dev server.
 * The server token must never act for a visitor beyond public data, so every request is
 * matched against a list of endpoints, rebuilt from checked parts, and limited to public repos.
 */
const API = 'https://api.github.com';
const OWNER_RE = /^[a-z\d](?:[a-z\d-]{0,38})$/i;
const NAME_RE = /^(?!\.{1,2}$)[\w.-]{1,100}$/;
const SHA = '[0-9a-f]{40}';
const REPO_REST_RE = new RegExp(`^(|languages|readme|commits|branches|branches/.+|compare/${SHA}\\.{3}${SHA}|git/trees/${SHA})$`, 'i');
const PARAMS = ['per_page', 'page', 'sha', 'path', 'ref', 'recursive', 'q', 'sort', 'order'];
const PASS_HEADERS = ['content-type', 'etag', 'link', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset'];
const ACCEPT_RE = /^application\/vnd\.github(\.raw)?(\+json)?$/;

const PUBLIC_TTL_MS = 5 * 60 * 1000;
const WINDOW_MS = 60 * 1000;
const MAX_PER_WINDOW = 400; // a commit history alone can take ~150 requests
const publicRepos = new Map(); // owner/name -> { at, ok }
const hits = new Map();        // ip -> { at, n }

const fail = (status, error) => ({ status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify({ error }) });

/** Decoded path parts -> { path, owner?, name? }, or null when the endpoint isn't one of ours. */
export function checkPath(parts) {
  // a branch like "feat/x" arrives as one part: split it so every piece gets the same checks
  const segments = parts.join('/').split('/');
  // "." and ".." would let a path climb to another endpoint, such as the token owner's account
  // eslint-disable-next-line no-control-regex
  if (segments.some((s) => !s || s === '.' || s === '..' || /[\\\u0000-\u001f]/.test(s))) return null;
  const [kind, a, b, ...rest] = segments;
  let out = null;
  if (kind === 'repos' && a && b && OWNER_RE.test(a) && NAME_RE.test(b) && REPO_REST_RE.test(rest.join('/'))) out = { owner: a, name: b };
  else if (kind === 'users' && segments.length === 3 && OWNER_RE.test(a) && b === 'repos') out = {};
  else if (kind === 'search' && segments.length === 2 && a === 'repositories') out = { search: true };
  if (!out) return null;
  out.path = `/${segments.map(encodeURIComponent).join('/')}`;
  return new URL(API + out.path).pathname === out.path ? out : null;
}

function tooMany(ip) {
  const now = Date.now();
  if (hits.size > 5000) hits.clear();
  const h = hits.get(ip);
  if (!h || now - h.at > WINDOW_MS) { hits.set(ip, { at: now, n: 1 }); return false; }
  h.n += 1;
  return h.n > MAX_PER_WINDOW;
}

/** The token may be able to see private repos. Visitors must not, so each repo is checked first. */
async function isPublic(owner, name, headers) {
  const key = `${owner}/${name}`.toLowerCase();
  const hit = publicRepos.get(key);
  if (hit && Date.now() - hit.at < PUBLIC_TTL_MS) return hit.ok;
  const res = await fetch(`${API}/repos/${owner}/${name}`, { headers });
  if (res.status === 403 || res.status === 429) return null; // rate limited: unknown
  const ok = res.ok && (await res.json()).private === false;
  if (publicRepos.size > 2000) publicRepos.clear();
  publicRepos.set(key, { at: Date.now(), ok });
  return ok;
}

/**
 * @param {{ segments: string[], query: URLSearchParams, accept?: string, etag?: string, site?: string, ip?: string, token: string }} req
 * @returns {Promise<{ status: number, headers: Record<string, string>, body: string | Buffer | null }>}
 */
export async function proxyGitHub({ segments, query, accept, etag, site, ip = '', token }) {
  if (!token) return fail(503, 'Server GitHub token is not configured.');
  if (site === 'cross-site') return fail(403, 'Not available from other sites.');
  const target = checkPath(segments);
  if (!target) return fail(403, 'Endpoint not allowed.');
  if (tooMany(ip)) return fail(429, 'Too many requests. Wait a minute and try again.');

  const params = new URLSearchParams();
  for (const k of PARAMS) if (query.has(k)) params.set(k, query.get(k).slice(0, 400));
  if (target.search) params.set('q', `${params.get('q') || ''} is:public`);

  const base = { 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${token}`, 'User-Agent': 'RepoScope' };
  const json = { ...base, Accept: 'application/vnd.github+json' };
  try {
    if (target.owner) {
      const ok = await isPublic(target.owner, target.name, json);
      if (ok === null) return fail(429, 'GitHub rate limit reached.');
      if (!ok) return fail(404, 'Not found.');
    }
    const qs = params.toString();
    const upstream = await fetch(`${API}${target.path}${qs ? `?${qs}` : ''}`, {
      headers: { ...base, Accept: ACCEPT_RE.test(accept || '') ? accept : json.Accept, ...(etag ? { 'If-None-Match': etag } : {}) },
    });
    const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
    for (const h of PASS_HEADERS) { const v = upstream.headers.get(h); if (v) headers[h] = v; }
    if (upstream.ok) {
      // trees are pinned to a commit, so the CDN can keep them for a day
      headers['cache-control'] = /\/git\/trees\//.test(target.path)
        ? 'public, s-maxage=86400, stale-while-revalidate=604800'
        : 'public, s-maxage=300, stale-while-revalidate=3600';
    }
    if (upstream.status === 304) return { status: 304, headers, body: null };
    if (target.search && upstream.ok) {
      const data = await upstream.json();
      data.items = (data.items || []).filter((r) => r.private === false);
      return { status: 200, headers, body: JSON.stringify(data) };
    }
    return { status: upstream.status, headers, body: Buffer.from(await upstream.arrayBuffer()) };
  } catch {
    return fail(502, 'Could not reach GitHub.');
  }
}
