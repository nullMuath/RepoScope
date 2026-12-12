/**
 * Vercel Serverless Function: /api/github/[...path]
 *
 * Public read-only GitHub data through a server-side GITHUB_TOKEN (5,000 req/hr) plus CDN caching,
 * without ever exposing the token to the browser. The checks live in ../_proxy.js.
 *
 * Set GITHUB_TOKEN in Vercel Project Settings -> Environment Variables
 * (use a fine-grained token with "Public Repositories (read-only)" and no other permissions).
 */
import { proxyGitHub } from '../_proxy.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const token = (process.env.GITHUB_TOKEN || '').trim();
  const { path, ...rest } = req.query || {};
  const segments = [].concat(path || []);
  if (segments.join('/') === 'status') {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ configured: Boolean(token) });
  }

  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(rest)) query.set(k, String([].concat(v)[0] ?? ''));
  const out = await proxyGitHub({
    segments,
    query,
    token,
    accept: req.headers.accept,
    etag: req.headers['if-none-match'],
    site: req.headers['sec-fetch-site'],
    ip: req.headers['x-real-ip'] || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(),
  });
  for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
  res.status(out.status);
  return out.body == null ? res.end() : res.send(out.body);
}
