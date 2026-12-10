// Supabase Edge Function: summarize-repo
// Handles 3 AI modes with one authenticated endpoint:
//   - mode: 'summary'  (default) -> whole-repo structured summary, cached per commit in repo_summaries
//   - mode: 'tour'               -> 5-7 stop guided reading tour of the repo
//   - mode: 'ask-file'           -> Q&A scoped to a single clicked file
//
// Secrets: supabase secrets set GEMINI_API_KEY=...   (optional: GEMINI_MODEL, AI_DAILY_LIMIT)
import { createClient } from 'npm:@supabase/supabase-js@2';

const MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite';
const DAILY_LIMIT = Number(Deno.env.get('AI_DAILY_LIMIT') ?? 20);

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.slice(0, n) : '');

function sanitizeContext(ctx: any) {
  const manifests: Record<string, string> = {};
  for (const [k, v] of Object.entries(ctx?.manifests ?? {}).slice(0, 6)) manifests[clip(k, 60)] = clip(v, 3000);
  return {
    description: clip(ctx?.description, 400),
    languages: (Array.isArray(ctx?.languages) ? ctx.languages : []).slice(0, 10).map((l: unknown) => clip(l, 40)),
    readme: clip(ctx?.readme, 6000),
    totalFiles: Number(ctx?.totalFiles) || 0,
    paths: (Array.isArray(ctx?.paths) ? ctx.paths : []).slice(0, 400).map((p: unknown) => clip(p, 200)),
    manifests,
  };
}

function buildSummaryPrompt(owner: string, name: string, c: ReturnType<typeof sanitizeContext>) {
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

function buildTourPrompt(owner: string, name: string, c: ReturnType<typeof sanitizeContext>) {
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

function buildFlowPrompt(
  owner: string,
  name: string,
  question: string,
  candidates: Array<{ path: string; snippets: string[]; imports: string[] }>,
) {
  const files = candidates.map((c) =>
    `FILE ${c.path}
  imports: ${c.imports.join(', ') || '(none among candidates)'}
${c.snippets.map((l) => `  > ${l}`).join('
')}`).join('

');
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

function buildAskFilePrompt(
  owner: string,
  name: string,
  path: string,
  content: string,
  question: string,
  repoPaths: string[],
  history: Array<{ role: string; text: string }>,
) {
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

function extractJson(raw: string) {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  return JSON.parse(cleaned);
}

async function callGemini(key: string, prompt: string, maxOutputTokens = 900, jsonMode = false) {
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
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
    console.error('model error', res.status, await res.text());
    return null;
  }
  const out = await res.json();
  return (out?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('').trim();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const authHeader = req.headers.get('Authorization') ?? '';
  const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: 'Sign in to use AI features.' }, 401);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }

  const mode = clip(body?.mode || 'summary', 20);
  const owner = clip(body?.owner, 39);
  const name = clip(body?.name, 100);
  const commitSha = clip(body?.commitSha, 40);
  if (!owner || !name || !/^[0-9a-f]{40}$/i.test(commitSha)) return json({ error: 'Bad request' }, 400);

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const key = Deno.env.get('GEMINI_API_KEY');
  if (!key) return json({ error: 'AI is not configured on the server yet.' }, 503);

  const checkLimit = async () => {
    const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const { count } = await admin.from('ai_usage').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('created_at', since);
    if ((count ?? 0) >= DAILY_LIMIT) {
      return `You've used ${DAILY_LIMIT}/${DAILY_LIMIT} AI requests today. Try again tomorrow.`;
    }
    return null;
  };

  /* ---------- MODE 1: WHOLE-REPO SUMMARY ---------- */
  if (mode === 'summary') {
    let { data: repo } = await admin.from('repos').select('id').eq('owner', owner).eq('name', name).maybeSingle();
    if (!repo) {
      const upserted = await admin
        .from('repos')
        .upsert({ owner, name, updated_at: new Date().toISOString() }, { onConflict: 'owner,name' })
        .select('id')
        .single();
      repo = upserted.data;
    }
    if (!repo) return json({ error: 'Could not register repository for summary cache.' }, 500);

    const { data: hit } = await admin.from('repo_summaries').select('summary').eq('repo_id', repo.id).eq('commit_sha', commitSha).maybeSingle();
    if (hit) return json({ summary: hit.summary, cached: true });

    const limited = await checkLimit();
    if (limited) return json({ error: limited }, 429);

    await admin.from('ai_usage').insert({ user_id: user.id, kind: 'summary' });
    const ctx = sanitizeContext(body?.context);
    const text = await callGemini(key, buildSummaryPrompt(owner, name, ctx), 900, true);
    if (!text) return json({ error: 'The AI is resting. Try again in a bit.' }, 502);

    let stored = text;
    try {
      const parsed = extractJson(text);
      const validPaths = new Set(ctx.paths);
      if (Array.isArray(parsed.startHere)) {
        parsed.startHere = parsed.startHere.filter((x: any) => x && validPaths.has(x.path)).slice(0, 4);
      }
      stored = JSON.stringify(parsed);
    } catch { /* keep raw text fallback */ }

    await admin.from('repo_summaries').upsert(
      { repo_id: repo.id, commit_sha: commitSha, summary: stored, model: MODEL, created_by: user.id },
      { onConflict: 'repo_id,commit_sha' },
    );
    return json({ summary: stored, cached: false });
  }

  /* ---------- MODE 2: GUIDED TOUR ---------- */
  if (mode === 'tour') {
    const limited = await checkLimit();
    if (limited) return json({ error: limited }, 429);

    await admin.from('ai_usage').insert({ user_id: user.id, kind: 'tour' });
    const ctx = sanitizeContext(body?.context);
    const text = await callGemini(key, buildTourPrompt(owner, name, ctx), 1100, true);
    if (!text) return json({ error: 'Could not generate a tour right now. Try again.' }, 502);

    try {
      const parsed = extractJson(text);
      const validPaths = new Set(ctx.paths);
      const stops = (Array.isArray(parsed.stops) ? parsed.stops : [])
        .filter((s: any) => s && typeof s.path === 'string' && validPaths.has(s.path))
        .slice(0, 7);
      if (!stops.length) return json({ error: 'Could not map tour stops to files in this repo.' }, 502);
      return json({ intro: clip(parsed.intro, 240), stops });
    } catch {
      return json({ error: 'The AI returned an unexpected tour format. Try again.' }, 502);
    }
  }

  /* ---------- MODE 3: ASK ABOUT A FILE ---------- */
  if (mode === 'ask-file') {
    const path = clip(body?.path, 300);
    const content = clip(body?.content, 18000);
    const question = clip(body?.question, 1400).trim();
    if (!path || !question) return json({ error: 'Pick a file and ask a question.' }, 400);

    const limited = await checkLimit();
    if (limited) return json({ error: limited }, 429);

    const repoPaths = (Array.isArray(body?.repoPaths) ? body.repoPaths : []).slice(0, 250).map((p: unknown) => clip(p, 200));
    const history = (Array.isArray(body?.history) ? body.history : [])
      .slice(-6)
      .map((h: any) => ({ role: h?.role === 'user' ? 'user' : 'assistant', text: clip(h?.text, 600) }));

    await admin.from('ai_usage').insert({ user_id: user.id, kind: 'ask_file' });
    const answer = await callGemini(key, buildAskFilePrompt(owner, name, path, content, question, repoPaths, history), 800, false);
    if (!answer) return json({ error: 'The AI is resting. Try again in a bit.' }, 502);

    return json({ answer });
  }

  /* ---------- MODE 4: ASK THE WHOLE REPO (ordered flow of files) ---------- */
  if (mode === 'ask-repo') {
    const question = clip(body?.question, 300).trim();
    const candidates = (Array.isArray(body?.candidates) ? body.candidates : []).slice(0, 10).map((c: any) => ({
      path: clip(c?.path, 200),
      snippets: (Array.isArray(c?.snippets) ? c.snippets : []).slice(0, 3).map((l: unknown) => clip(l, 160)),
      imports: (Array.isArray(c?.imports) ? c.imports : []).slice(0, 8).map((p: unknown) => clip(p, 200)),
    })).filter((c: any) => c.path);
    if (!question || !candidates.length) return json({ error: 'Ask a question about the repo.' }, 400);

    const limited = await checkLimit();
    if (limited) return json({ error: limited }, 429);

    await admin.from('ai_usage').insert({ user_id: user.id, kind: 'ask_repo' });
    const text = await callGemini(key, buildFlowPrompt(owner, name, question, candidates), 1000, true);
    if (!text) return json({ error: 'The AI is resting. Try again in a bit.' }, 502);

    try {
      const parsed = extractJson(text);
      const valid = new Set(candidates.map((c: any) => c.path));
      const stops = (Array.isArray(parsed.stops) ? parsed.stops : [])
        .filter((s: any) => s && typeof s.path === 'string' && valid.has(s.path))
        .slice(0, 7)
        .map((s: any) => ({ path: s.path, title: clip(s.title, 40), role: clip(s.role, 16), explanation: clip(s.explanation, 280) }));
      if (!stops.length) return json({ error: 'Could not map that question to files in this repo.' }, 502);
      return json({ intro: clip(parsed.answer, 320), stops });
    } catch {
      return json({ error: 'The AI returned an unexpected format. Try again.' }, 502);
    }
  }

  return json({ error: 'Unknown mode' }, 400);
});
