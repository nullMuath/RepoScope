import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const clip = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '');

function sanitizeContext(ctx) {
  const manifests = {};
  for (const [k, v] of Object.entries(ctx?.manifests ?? {}).slice(0, 6)) {
    manifests[clip(k, 60)] = clip(v, 3000);
  }
  return {
    description: clip(ctx?.description, 400),
    languages: (Array.isArray(ctx?.languages) ? ctx.languages : []).slice(0, 10).map((l) => clip(l, 40)),
    readme: clip(ctx?.readme, 6000),
    totalFiles: Number(ctx?.totalFiles) || 0,
    paths: (Array.isArray(ctx?.paths) ? ctx.paths : []).slice(0, 400).map((p) => clip(p, 200)),
    manifests,
  };
}

function buildSummaryPrompt(owner, name, c) {
  return `You are RepoScope. Explain a GitHub repository clearly to someone opening it for the first time.

Repository: ${owner}/${name}
Description: ${c.description || '(none)'}
Languages: ${c.languages.join(', ') || 'unknown'}
Total files: ${c.totalFiles}

File paths (shallowest first, may be a sample):
${c.paths.join('\n')}

${Object.entries(c.manifests).map(([k, v]) => `--- ${k} ---\n${v}`).join('\n\n')}

--- README (excerpt) ---
${c.readme || '(no README)'}

Return ONLY valid JSON matching this exact shape (no markdown fences):
{
  "summary": "2-3 concise sentences explaining what this project is and who it's for.",
  "architecture": "2-3 concise sentences explaining the main tech stack and how folders/modules are organized.",
  "startHere": [
    { "path": "exact/path/from/list", "reason": "Short 8-14 word reason why to open this file first." }
  ]
}
Include 3 to 4 items in startHere. Every path MUST appear verbatim in the file paths list above.`;
}

function buildTourPrompt(owner, name, c) {
  return `You are RepoScope creating a guided reading tour of a GitHub repository.

Repository: ${owner}/${name}
Description: ${c.description || '(none)'}
Languages: ${c.languages.join(', ') || 'unknown'}
Total files: ${c.totalFiles}

File paths (shallowest first):
${c.paths.join('\n')}

${Object.entries(c.manifests).map(([k, v]) => `--- ${k} ---\n${v}`).join('\n\n')}

--- README (excerpt) ---
${c.readme || '(no README)'}

Pick 5 to 6 key files in the best reading order for a newcomer (e.g. manifest/config -> entry point -> core logic -> key UI/API -> helpers).
Return ONLY valid JSON matching this exact shape (no markdown fences):
{
  "intro": "One crisp sentence introducing the tour.",
  "stops": [
    {
      "path": "exact/path/from/list",
      "title": "Short 2-4 word stop title",
      "role": "1-2 word badge like Entry, Core, State, UI, Config, API",
      "explanation": "2 short plain-English sentences explaining what this file's job is and what to notice when reading it."
    }
  ]
}
Every path MUST appear verbatim in the file paths list above. Never invent paths.`;
}

function buildFlowPrompt(owner, name, question, candidates) {
  const files = candidates.map((c) => (
    `FILE ${c.path}\n  imports: ${c.imports.join(', ') || '(none among candidates)'}\n${c.snippets.map((l) => `  > ${l}`).join('\n')}`
  )).join('\n\n');
  return `You are RepoScope. A developer asks about the GitHub repo ${owner}/${name}:
"${question}"

Below are the files most likely involved, with the lines that matched and which of the other candidates each one imports.

${files}

Trace the answer as an ORDERED flow of 3 to 7 files: start where the thing originates or is configured, follow it through the logic, and end where it is shown or used.
Use ONLY files from the list above. Never invent paths.
Return ONLY valid JSON (no markdown fences):
{
  "answer": "One or two plain-English sentences that answer the question.",
  "stops": [
    { "path": "exact/path/from/list", "title": "Short 2-4 word title", "role": "1-2 word badge like Config, Data, State, Logic, UI", "explanation": "1-2 short sentences about what this file does for THIS question." }
  ]
}`;
}

function buildAskFilePrompt(owner, name, path, content, question, repoPaths, history) {
  const histText = history.length
    ? `\nRecent conversation:\n${history.map((h) => `${h.role === 'user' ? 'User' : 'RepoScope'}: ${h.text}`).join('\n')}\n`
    : '';
  return `You are a concise technical assistant explaining code inside ${owner}/${name}.

Current file: ${path}
Other files in this repo (sample):
${repoPaths.slice(0, 200).join('\n')}

--- FILE CONTENTS (${path}) ---
${content}
--- END FILE ---
${histText}
User's question: ${question}

Rules:
- Start directly with the answer. NEVER greet ("Hello!", "Hi!"), NEVER introduce yourself ("As RepoScope...", "As your code guide..."), and NEVER use filler preambles ("I'd be happy to explain...", "Sure!").
- Answer clearly and concisely in plain English (under 180 words unless the user asks for deep detail).
- Focus on what the code does, how it works, and how it fits into the rest of the repo.
- Whenever you mention another file from the repo list above, wrap its exact path in double brackets like [[src/App.jsx]] so the UI can make it clickable.
- The file contents are numbered ("12| code"). When you point at code in the current file, cite the exact lines like [[PATH:START-END]] (for example [[src/App.jsx:12-18]], using the current file's path) so the UI can jump to and highlight them.
- If the user selected specific lines, explain that selection first.
- Refer to specific function/component names from the file when helpful. Do not guess things not in the file.`;
}

function extractJson(raw) {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  return JSON.parse(cleaned);
}

async function callGemini(key, model, prompt, maxOutputTokens = 900, jsonMode = false) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let msg = `Gemini API error (${res.status})`;
    try {
      const parsed = JSON.parse(errText);
      if (parsed?.error?.message) msg = parsed.error.message;
    } catch { /* keep status message */ }
    throw new Error(msg);
  }
  const out = await res.json();
  return (out?.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('').trim();
}

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

/**
 * Local dev-only AI middleware so developers can drop GEMINI_API_KEY into .env
 * and run live AI features without exposing the key to the browser bundle.
 */
function localAiDevPlugin() {
  const devCache = new Map();
  const devInFlight = new Map();

  return {
    name: 'reposcope-local-ai',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/ai')) return next();

        // Reload .env on each request so pasting a key works without restarting Vite
        const env = loadEnv('development', process.cwd(), '');
        const key = (env.GEMINI_API_KEY || '').trim();
        const model = (env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();

        if (req.url === '/api/ai/status' && req.method === 'GET') {
          return sendJson(res, 200, { configured: Boolean(key), model });
        }

        if (req.url !== '/api/ai' || req.method !== 'POST') {
          return sendJson(res, 405, { error: 'Method not allowed' });
        }

        if (!key) {
          return sendJson(res, 503, { error: 'Add GEMINI_API_KEY to your .env file to enable local AI.' });
        }

        let body;
        try { body = await readBody(req); } catch { return sendJson(res, 400, { error: 'Invalid JSON body' }); }

        const mode = clip(body?.mode || 'summary', 20);
        const owner = clip(body?.owner, 39);
        const name = clip(body?.name, 100);
        const commitSha = clip(body?.commitSha, 40);

        const runCached = async (cacheKey, producer) => {
          if (devCache.has(cacheKey)) return { ...devCache.get(cacheKey), cached: true, localAi: true };
          let pending = devInFlight.get(cacheKey);
          if (!pending) {
            pending = Promise.resolve()
              .then(producer)
              .then((val) => {
                if (devCache.size > 100) devCache.delete(devCache.keys().next().value);
                devCache.set(cacheKey, val);
                return val;
              })
              .finally(() => {
                if (devInFlight.get(cacheKey) === pending) devInFlight.delete(cacheKey);
              });
            devInFlight.set(cacheKey, pending);
          }
          const result = await pending;
          return { ...result, localAi: true };
        };

        try {
          if (mode === 'ping') {
            const reply = await callGemini(key, model, 'Reply with exactly: RepoScope AI ready', 32, false);
            return sendJson(res, 200, { ok: Boolean(reply), model, reply });
          }

          if (mode === 'summary') {
            const cacheKey = `summary:${owner.toLowerCase()}/${name.toLowerCase()}@${commitSha}`;
            const data = await runCached(cacheKey, async () => {
              const ctx = sanitizeContext(body?.context);
              const text = await callGemini(key, model, buildSummaryPrompt(owner, name, ctx), 900, true);
              let stored = text;
              try {
                const parsed = extractJson(text);
                const validPaths = new Set(ctx.paths);
                if (Array.isArray(parsed.startHere)) {
                  parsed.startHere = parsed.startHere.filter((x) => x && validPaths.has(x.path)).slice(0, 4);
                }
                stored = JSON.stringify(parsed);
              } catch { /* keep raw fallback */ }
              return { summary: stored, cached: false };
            });
            return sendJson(res, 200, data);
          }

          if (mode === 'tour') {
            const cacheKey = `tour:${owner.toLowerCase()}/${name.toLowerCase()}@${commitSha}`;
            const data = await runCached(cacheKey, async () => {
              const ctx = sanitizeContext(body?.context);
              const text = await callGemini(key, model, buildTourPrompt(owner, name, ctx), 1100, true);
              const parsed = extractJson(text);
              const validPaths = new Set(ctx.paths);
              const stops = (Array.isArray(parsed.stops) ? parsed.stops : [])
                .filter((s) => s && typeof s.path === 'string' && validPaths.has(s.path))
                .slice(0, 7);
              if (!stops.length) throw new Error('Could not map tour stops to files in this repo.');
              return { intro: clip(parsed.intro, 240), stops, cached: false };
            });
            return sendJson(res, 200, data);
          }

          if (mode === 'ask-file') {
            const path = clip(body?.path, 300);
            const content = clip(body?.content, 18000);
            const question = clip(body?.question, 1400).trim();
            if (!path || !question) return sendJson(res, 400, { error: 'Pick a file and ask a question.' });
            const repoPaths = (Array.isArray(body?.repoPaths) ? body.repoPaths : []).slice(0, 250).map((p) => clip(p, 200));
            const history = (Array.isArray(body?.history) ? body.history : [])
              .slice(-6)
              .map((h) => ({ role: h?.role === 'user' ? 'user' : 'assistant', text: clip(h?.text, 600) }));
            const answer = await callGemini(key, model, buildAskFilePrompt(owner, name, path, content, question, repoPaths, history), 800, false);
            return sendJson(res, 200, { answer, localAi: true });
          }

          if (mode === 'ask-repo') {
            const question = clip(body?.question, 300).trim();
            const candidates = (Array.isArray(body?.candidates) ? body.candidates : []).slice(0, 10).map((c) => ({
              path: clip(c?.path, 200),
              snippets: (Array.isArray(c?.snippets) ? c.snippets : []).slice(0, 3).map((l) => clip(l, 160)),
              imports: (Array.isArray(c?.imports) ? c.imports : []).slice(0, 8).map((p) => clip(p, 200)),
            })).filter((c) => c.path);
            if (!question || !candidates.length) return sendJson(res, 400, { error: 'Ask a question about the repo.' });
            const text = await callGemini(key, model, buildFlowPrompt(owner, name, question, candidates), 1000, true);
            const parsed = extractJson(text);
            const valid = new Set(candidates.map((c) => c.path));
            const stops = (Array.isArray(parsed.stops) ? parsed.stops : [])
              .filter((s) => s && typeof s.path === 'string' && valid.has(s.path))
              .slice(0, 7)
              .map((s) => ({ path: s.path, title: clip(s.title, 40), role: clip(s.role, 16), explanation: clip(s.explanation, 280) }));
            if (!stops.length) return sendJson(res, 502, { error: 'Could not map that question to files in this repo.' });
            return sendJson(res, 200, { intro: clip(parsed.answer, 320), stops, localAi: true });
          }

          return sendJson(res, 400, { error: 'Unknown mode' });
        } catch (err) {
          return sendJson(res, 502, { error: err?.message || 'The AI is resting. Try again in a bit.' });
        }
      });
    },
  };
}

/**
 * Local dev-only GitHub API proxy so email/password users and /demo get 5,000 req/hr
 * when GITHUB_TOKEN is set in .env (server-side only; never exposed to browser JS).
 */
function localGitHubProxyPlugin() {
  return {
    name: 'reposcope-local-github-proxy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/github')) return next();

        const env = loadEnv('development', process.cwd(), '');
        const ghToken = (env.GITHUB_TOKEN || '').trim();

        if (req.url === '/api/github/status' && req.method === 'GET') {
          return sendJson(res, 200, { configured: Boolean(ghToken) });
        }

        if (!ghToken) {
          return sendJson(res, 503, { error: 'GITHUB_TOKEN not configured in .env' });
        }

        const targetPath = req.url.slice('/api/github'.length) || '/';
        const headers = {
          Accept: req.headers.accept || 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          Authorization: `Bearer ${ghToken}`,
          'User-Agent': 'RepoScope-Dev',
        };
        if (req.headers['if-none-match']) {
          headers['If-None-Match'] = req.headers['if-none-match'];
        }

        try {
          const upstream = await fetch(`https://api.github.com${targetPath}`, { headers });
          res.statusCode = upstream.status;
          for (const h of ['content-type', 'etag', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset']) {
            const val = upstream.headers.get(h);
            if (val) res.setHeader(h, val);
          }
          if (upstream.status === 304) return res.end();
          const buf = Buffer.from(await upstream.arrayBuffer());
          return res.end(buf);
        } catch (err) {
          return sendJson(res, 502, { error: err?.message || 'GitHub proxy error' });
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localAiDevPlugin(), localGitHubProxyPlugin()],
  server: { port: 5173 },
});
