// Supabase Edge Function: summarize-repo
// POST { owner, name, commitSha, context } with the user's JWT (supabase.functions.invoke adds it).
// 1. verify the user  2. return the cached summary for this commit if there is one
// 3. enforce a daily limit  4. ask the model  5. cache + return
//
// Secrets: supabase secrets set GEMINI_API_KEY=...   (optional: GEMINI_MODEL, AI_DAILY_LIMIT)
import { createClient } from 'npm:@supabase/supabase-js@2';

const MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-2.5-flash';
const DAILY_LIMIT = Number(Deno.env.get('AI_DAILY_LIMIT') ?? 20);

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

// Hard caps so a client can't turn this into a free general-purpose prompt endpoint.
const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.slice(0, n) : '');
function sanitize(ctx: any) {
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

function buildPrompt(owner: string, name: string, c: ReturnType<typeof sanitize>) {
  return `You are RepoScope. Explain a GitHub repository to someone who has never seen it.

Repository: ${owner}/${name}
Description: ${c.description || '(none)'}
Languages: ${c.languages.join(', ') || 'unknown'}
Total files: ${c.totalFiles}

File paths (shallowest first, may be a sample):
${c.paths.join('\n')}

${Object.entries(c.manifests).map(([k, v]) => `--- ${k} ---\n${v}`).join('\n\n')}

--- README (excerpt) ---
${c.readme || '(no README)'}

Write 3 short paragraphs in plain English, no markdown headings, no bullet lists:
1. What this project is and who it's for.
2. How it's built: main technologies and how the folders are organised.
3. Where to start reading: name 2-4 specific files from the list above and why.
Be concrete. If something is unclear from the files, say so instead of guessing. Under 220 words.`;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const authHeader = req.headers.get('Authorization') ?? '';
  const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: 'Sign in to use AI summaries.' }, 401);

  let body: any;
  try { body = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }
  const owner = clip(body?.owner, 39), name = clip(body?.name, 100), commitSha = clip(body?.commitSha, 40);
  if (!owner || !name || !/^[0-9a-f]{40}$/i.test(commitSha)) return json({ error: 'Bad request' }, 400);

  // service role: bypasses RLS for the cache + usage writes
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

  const { data: repo } = await admin.from('repos').select('id').eq('owner', owner).eq('name', name).maybeSingle();
  if (!repo) return json({ error: 'Open the repo first so it is saved, then try again.' }, 404);

  const { data: hit } = await admin.from('repo_summaries').select('summary').eq('repo_id', repo.id).eq('commit_sha', commitSha).maybeSingle();
  if (hit) return json({ summary: hit.summary, cached: true });

  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { count } = await admin.from('ai_usage').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('created_at', since);
  if ((count ?? 0) >= DAILY_LIMIT) return json({ error: `You've used ${DAILY_LIMIT}/${DAILY_LIMIT} summaries today. Try again tomorrow.` }, 429);

  const key = Deno.env.get('GEMINI_API_KEY');
  if (!key) return json({ error: 'AI is not configured on the server yet.' }, 503);

  await admin.from('ai_usage').insert({ user_id: user.id, kind: 'summary' });

  const prompt = buildPrompt(owner, name, sanitize(body?.context));
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.3, maxOutputTokens: 800 },
    }),
  });
  if (!res.ok) {
    console.error('model error', res.status, await res.text());
    return json({ error: 'The AI is resting. Try again in a bit.' }, 502);
  }
  const out = await res.json();
  const summary: string = (out?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? '').join('').trim();
  if (!summary) return json({ error: 'The AI returned nothing. Try again.' }, 502);

  await admin.from('repo_summaries').upsert(
    { repo_id: repo.id, commit_sha: commitSha, summary, model: MODEL, created_by: user.id },
    { onConflict: 'repo_id,commit_sha' },
  );
  return json({ summary, cached: false });
});
