/**
 * Vercel Serverless Function: /api/github/[...path]
 *
 * Proxies public read-only GitHub REST API requests using a server-side GITHUB_TOKEN
 * (5,000 req/hr) plus Vercel Edge CDN caching so all visitors share cached responses
 * without ever exposing the token to the browser.
 *
 * Set GITHUB_TOKEN in Vercel Project Settings -> Environment Variables
 * (use a Fine-grained token with "Public Repositories (read-only)" and no other permissions).
 */

const ALLOWED_RE = /^\/(repos\/[^/]+\/[^/]+(\/(branches(\/[^?]+)?|languages|readme|git\/trees\/[0-9a-f]{40}))?|search\/repositories)$/i;

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const ghToken = (process.env.GITHUB_TOKEN || '').trim();
  const rawSegments = req.query.path;
  const segments = Array.isArray(rawSegments) ? rawSegments : rawSegments ? [rawSegments] : [];
  const subPath = '/' + segments.join('/');

  if (subPath === '/status') {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ configured: Boolean(ghToken) });
  }

  if (!ghToken) {
    return res.status(503).json({ error: 'Server GitHub token is not configured.' });
  }

  if (!ALLOWED_RE.test(subPath)) {
    return res.status(403).json({ error: 'Endpoint not allowed.' });
  }

  // Forward only safe query params (exclude Vercel's internal `path` catch-all param)
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(req.query || {})) {
    if (k === 'path') continue;
    if (Array.isArray(v)) v.forEach((item) => qs.append(k, String(item)));
    else if (v != null) qs.set(k, String(v));
  }
  const queryStr = qs.toString() ? `?${qs.toString()}` : '';

  const headers = {
    Accept: req.headers.accept || 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    Authorization: `Bearer ${ghToken}`,
    'User-Agent': 'RepoScope',
  };
  if (req.headers['if-none-match']) {
    headers['If-None-Match'] = req.headers['if-none-match'];
  }

  try {
    const upstream = await fetch(`https://api.github.com${subPath}${queryStr}`, { headers });

    // Immutable git trees cache on Vercel's Edge CDN for 24h; mutable endpoints for 5m + 1h SWR
    const isImmutableTree = /\/git\/trees\/[0-9a-f]{40}$/i.test(subPath);
    if (upstream.ok) {
      res.setHeader(
        'Cache-Control',
        isImmutableTree
          ? 'public, s-maxage=86400, stale-while-revalidate=604800'
          : 'public, s-maxage=300, stale-while-revalidate=3600',
      );
    }

    for (const h of ['content-type', 'etag', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset']) {
      const val = upstream.headers.get(h);
      if (val) res.setHeader(h, val);
    }

    res.status(upstream.status);
    if (upstream.status === 304) return res.end();
    const buf = Buffer.from(await upstream.arrayBuffer());
    return res.send(buf);
  } catch (err) {
    return res.status(502).json({ error: err?.message || 'GitHub proxy error' });
  }
}
