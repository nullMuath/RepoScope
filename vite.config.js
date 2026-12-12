import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { proxyGitHub } from './api/_proxy.js';
import { MAX_BODY_CHARS, prepare, run } from './supabase/functions/summarize-repo/core.js';

// .env is read on each request, so pasting a key works without restarting Vite
const env = (name) => (loadEnv('development', process.cwd(), '')[name] || '').trim();

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > MAX_BODY_CHARS) { reject(new Error('too large')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

/** Other websites open in the same browser can reach localhost, so only the app's own pages may use the keys. */
const fromThisApp = (req) => {
  const { origin, host } = req.headers;
  if (origin) { try { return new URL(origin).host === host; } catch { return false; } }
  return !['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']);
};

/**
 * Local dev-only AI middleware so developers can drop GEMINI_API_KEY into .env
 * and run live AI features without exposing the key to the browser bundle.
 */
function localAiDevPlugin() {
  const cache = new Map(); // finished summaries and tours, or the promise of one in progress

  return {
    name: 'reposcope-local-ai',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/ai')) return next();
        if (!fromThisApp(req)) return sendJson(res, 403, { error: 'Not available from other sites.' });

        const key = env('GEMINI_API_KEY');
        const model = env('GEMINI_MODEL') || 'gemini-3.5-flash-lite';
        if (req.url === '/api/ai/status' && req.method === 'GET') return sendJson(res, 200, { configured: Boolean(key), model });
        if (req.url !== '/api/ai' || req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed' });
        if (!key) return sendJson(res, 503, { error: 'Add GEMINI_API_KEY to your .env file to enable local AI.' });

        let body;
        try { body = await readBody(req); } catch { return sendJson(res, 400, { error: 'Bad request' }); }
        if (body?.mode === 'ping') {
          const ok = await run({ system: 'Reply with exactly: ready', user: 'ping', maxTokens: 32, json: false, finish: () => true }, { key, model }).catch(() => null);
          return sendJson(res, ok ? 200 : 502, ok ? { ok: true, model } : { error: 'The AI did not answer. Check the key in .env.' });
        }

        const job = prepare(body);
        if (job.error) return sendJson(res, 400, { error: job.error });
        const cacheKey = ['summary', 'tour'].includes(job.mode) ? `${job.mode}:${job.owner}/${job.name}@${job.commitSha}`.toLowerCase() : null;
        const cached = cacheKey && cache.has(cacheKey);
        const pending = cached ? cache.get(cacheKey) : run(job, { key, model }).catch(() => null);
        if (cacheKey && !cached) {
          if (cache.size > 100) cache.delete(cache.keys().next().value);
          cache.set(cacheKey, pending);
        }
        const result = await pending;
        if (!result) {
          if (cacheKey) cache.delete(cacheKey);
          return sendJson(res, 502, { error: 'The AI is resting. Try again in a bit.' });
        }
        return sendJson(res, 200, { ...result, cached: Boolean(cached), localAi: true });
      });
    },
  };
}

/**
 * Local dev-only GitHub API proxy so email/password users and /demo get 5,000 req/hr
 * when GITHUB_TOKEN is set in .env. Same checks as production: see api/_proxy.js.
 */
function localGitHubProxyPlugin() {
  return {
    name: 'reposcope-local-github-proxy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/github')) return next();
        if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });

        const token = env('GITHUB_TOKEN');
        const [path, qs = ''] = req.url.slice('/api/github'.length).split('?');
        let segments;
        try { segments = path.replace(/^\//, '').split('/').map(decodeURIComponent); } catch { return sendJson(res, 400, { error: 'Bad request' }); }
        if (segments.join('/') === 'status') return sendJson(res, 200, { configured: Boolean(token) });

        const out = await proxyGitHub({
          segments,
          query: new URLSearchParams(qs),
          token,
          accept: req.headers.accept,
          etag: req.headers['if-none-match'],
          site: fromThisApp(req) ? 'same-origin' : 'cross-site',
          ip: 'local',
        });
        res.statusCode = out.status;
        for (const [k, v] of Object.entries(out.headers)) res.setHeader(k, v);
        return res.end(out.body ?? undefined);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localAiDevPlugin(), localGitHubProxyPlugin()],
  server: { port: 5173 },
});
