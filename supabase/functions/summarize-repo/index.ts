// Supabase Edge Function: summarize-repo
// One signed-in endpoint for every AI request: summary, tour, questions and comparisons (see core.js).
// Summaries are cached per account, and only for repos GitHub confirms are public.
// Needs supabase/migrations/004_privacy.sql.
//
// Secrets: supabase secrets set GEMINI_API_KEY=...
// Optional: GEMINI_MODEL, AI_DAILY_LIMIT, AI_MINUTE_LIMIT, GITHUB_TOKEN (public read-only, for the public-repo check),
//           ALLOWED_ORIGINS (comma separated, e.g. https://your-site.vercel.app,http://localhost:5173)
import { createClient } from 'npm:@supabase/supabase-js@2';
import { MAX_BODY_CHARS, prepare, run } from './core.js';

const MODEL = Deno.env.get('GEMINI_MODEL') ?? 'gemini-3.5-flash-lite';
const DAILY_LIMIT = Number(Deno.env.get('AI_DAILY_LIMIT') ?? 50);
const MINUTE_LIMIT = Number(Deno.env.get('AI_MINUTE_LIMIT') ?? 8);
const ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const RESTING = 'The AI is resting. Try again in a bit.';

function corsFor(req: Request) {
  const origin = req.headers.get('Origin') ?? '';
  return {
    'Access-Control-Allow-Origin': !ORIGINS.length ? '*' : ORIGINS.includes(origin) ? origin : ORIGINS[0],
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

/** Only true when GitHub says so. Any doubt counts as private, so nothing is stored. */
async function isPublicRepo(owner: string, name: string) {
  try {
    const token = Deno.env.get('GITHUB_TOKEN');
    const res = await fetch(`https://api.github.com/repos/${owner}/${name}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'RepoScope', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    return res.ok && (await res.json()).private === false;
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  const cors = corsFor(req);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: 'Sign in to use AI features.' }, 401);

  if (Number(req.headers.get('Content-Length') ?? 0) > MAX_BODY_CHARS * 2) return json({ error: 'Request too large.' }, 413);
  let body: any;
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_CHARS) return json({ error: 'Request too large.' }, 413);
    body = JSON.parse(raw);
  } catch { return json({ error: 'Bad request' }, 400); }

  const key = Deno.env.get('GEMINI_API_KEY');
  if (!key) return json({ error: 'AI is not configured on the server yet.' }, 503);

  const job: any = prepare(body);
  if (job.error) return json({ error: job.error }, 400);

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { owner, name, commitSha } = job;

  const findRepo = async () =>
    (await admin.from('repos').select('id').eq('added_by', user.id).eq('owner', owner).eq('name', name).maybeSingle()).data;
  if (job.mode === 'summary') {
    const repo = await findRepo();
    if (repo) {
      const { data: hit } = await admin.from('repo_summaries').select('summary').eq('repo_id', repo.id).eq('commit_sha', commitSha).maybeSingle();
      if (hit) return json({ summary: hit.summary, cached: true });
    }
  }

  // counted and recorded in one step, so parallel requests can't slip past the limit
  const { data: claim, error: claimError } = await admin.rpc('claim_ai_request', {
    p_user: user.id, p_kind: job.mode.replace('-', '_'), p_daily: DAILY_LIMIT, p_per_minute: MINUTE_LIMIT,
  });
  if (claimError) { console.error('limit check failed', claimError.code); return json({ error: RESTING }, 503); }
  if (claim === 'daily') return json({ error: `You've used ${DAILY_LIMIT}/${DAILY_LIMIT} AI requests today. Try again tomorrow.` }, 429);
  if (claim !== 'ok') return json({ error: 'That was a lot of questions at once. Wait a minute and try again.' }, 429);

  const result: any = await run(job, { key, model: MODEL }).catch(() => null);
  if (!result) return json({ error: RESTING }, 502);

  if (job.mode === 'summary' && await isPublicRepo(owner, name)) {
    const repo = await findRepo()
      ?? (await admin.from('repos').insert({ owner, name, added_by: user.id }).select('id').maybeSingle()).data
      ?? await findRepo();
    if (repo) {
      await admin.from('repo_summaries').upsert(
        { repo_id: repo.id, commit_sha: commitSha, summary: result.summary, model: MODEL, created_by: user.id },
        { onConflict: 'repo_id,commit_sha' },
      );
    }
  }
  return json(result);
});
