/**
 * Database queries (Supabase Postgres). Row Level Security on the server decides what each user can see,
 * so these functions never filter by user id for security, only for correctness.
 */
import { supabase } from './supabase';
import { AppError } from './errors';

function db() {
  if (!supabase) throw new AppError('config', 'Supabase is not configured yet. Add your keys to .env.');
  return supabase;
}
function check({ data, error }) {
  if (error) throw new AppError('db', error.message);
  return data;
}

/* ---------- profile ---------- */
export async function getProfile(userId) {
  return check(await db().from('profiles').select('*').eq('id', userId).maybeSingle());
}

export async function updateProfile(userId, patch) {
  // role is never sent from the client
  const allowed = ['display_name', 'bio', 'avatar_url', 'github_login', 'location', 'company', 'website'];
  const clean = {};
  for (const k of allowed) {
    if (patch[k] !== undefined) clean[k] = patch[k];
  }
  const res = await db().from('profiles').update(clean).eq('id', userId).select().single();
  if (res.error && /column|schema cache/i.test(res.error.message)) {
    // Graceful fallback if 002_profile_and_account.sql has not been applied yet
    const core = {};
    for (const k of ['display_name', 'bio', 'avatar_url', 'github_login']) {
      if (clean[k] !== undefined) core[k] = clean[k];
    }
    return check(await db().from('profiles').update(core).eq('id', userId).select().single());
  }
  return check(res);
}

/** Resize an image file to a square JPEG blob (max 256px) for fast avatar storage. */
async function resizeAvatar(file, max = 256) {
  const bitmap = await createImageBitmap(file);
  const size = Math.min(bitmap.width, bitmap.height);
  const sx = (bitmap.width - size) / 2;
  const sy = (bitmap.height - size) / 2;
  const out = Math.min(size, max);
  const canvas = document.createElement('canvas');
  canvas.width = out;
  canvas.height = out;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, sx, sy, size, size, 0, 0, out, out);
  bitmap.close?.();
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  return { blob, dataUrl };
}

/** Upload avatar to Supabase Storage `avatars` bucket; falls back to a compact data URL if storage isn't set up. */
export async function uploadAvatar(userId, file) {
  const client = db();
  const { blob, dataUrl } = await resizeAvatar(file, 256);
  if (blob) {
    const path = `${userId}/avatar.jpg`;
    const { error } = await client.storage.from('avatars').upload(path, blob, {
      contentType: 'image/jpeg',
      upsert: true,
    });
    if (!error) {
      const { data } = client.storage.from('avatars').getPublicUrl(path);
      if (data?.publicUrl) return `${data.publicUrl}?t=${Date.now()}`;
    }
  }
  return dataUrl;
}

/* ---------- account stats, usage, data & deletion ---------- */
export async function getAccountStats() {
  const client = db();
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const [savedRes, recentAiRes, totalAiRes] = await Promise.all([
    client.from('saved_repos').select('id, is_favorite'),
    client.from('ai_usage').select('id, kind, created_at').gte('created_at', since).order('created_at', { ascending: false }),
    client.from('ai_usage').select('id', { count: 'exact', head: true }),
  ]);
  const saved = savedRes.data || [];
  const recentAi = recentAiRes.data || [];
  const byKind = {};
  for (const row of recentAi) byKind[row.kind] = (byKind[row.kind] || 0) + 1;
  return {
    savedCount: saved.length,
    favoriteCount: saved.filter((s) => s.is_favorite).length,
    aiToday: recentAi.length,
    aiTotal: totalAiRes.count ?? recentAi.length,
    aiByKind: byKind,
  };
}

export async function listAiUsage(limit = 200) {
  return check(await db().from('ai_usage').select('id, kind, created_at').order('created_at', { ascending: false }).limit(limit));
}

export async function clearSavedRepos(userId) {
  return check(await db().from('saved_repos').delete().eq('user_id', userId));
}

export async function deleteOwnAccount(userId) {
  if (userId) await db().storage.from('avatars').remove([`${userId}/avatar.jpg`]).catch(() => {}); // files don't go with the account
  const { error } = await db().rpc('delete_own_account');
  if (error) {
    if (/function .*delete_own_account/i.test(error.message)) {
      throw new AppError('config', 'Account deletion requires running supabase/migrations/002_profile_and_account.sql in your Supabase SQL editor.');
    }
    throw new AppError('db', error.message);
  }
}

/* ---------- repos (this account's own records of public repos) ---------- */
async function upsertRepo(userId, meta) {
  const row = {
    added_by: userId,
    owner: meta.owner.login,
    name: meta.name,
    description: meta.description,
    default_branch: meta.default_branch,
    stars: meta.stargazers_count,
    forks: meta.forks_count,
    language: meta.language,
    html_url: meta.html_url,
    is_private: false,
    updated_at: new Date().toISOString(),
  };
  return check(await db().from('repos').upsert(row, { onConflict: 'added_by,owner,name' }).select('id').single());
}

/* ---------- library (saved_repos) ---------- */

/** Add a repo to the user's library, or bump it to the top if it's already there. */
export async function saveRepo(userId, meta) {
  const { id: repo_id } = await upsertRepo(userId, meta);
  return check(await db().from('saved_repos')
    .upsert({ user_id: userId, repo_id, last_opened_at: new Date().toISOString() }, { onConflict: 'user_id,repo_id' })
    .select('id, is_favorite').single());
}

export async function listSavedRepos() {
  return check(await db().from('saved_repos')
    .select('id, is_favorite, last_opened_at, repo:repos(id, owner, name, description, language, stars, forks, is_private)')
    .order('last_opened_at', { ascending: false }));
}

export async function isSaved(owner, name) {
  const rows = check(await db().from('saved_repos').select('id, is_favorite, repo:repos!inner(owner, name)')
    .eq('repo.owner', owner).eq('repo.name', name).limit(1));
  return rows[0] || null;
}

export async function setFavorite(savedId, value) {
  return check(await db().from('saved_repos').update({ is_favorite: value }).eq('id', savedId));
}

export async function removeSaved(savedId) {
  return check(await db().from('saved_repos').delete().eq('id', savedId));
}

/* ---------- comparisons (saved head-to-heads) ---------- */

/** True when the error means 003_comparisons.sql has not been applied yet. */
export function isMissingTable(err) {
  return /schema cache|does not exist/i.test(err?.message || '');
}

export async function listComparisonRows(limit = 60) {
  return check(await db().from('comparisons')
    .select('id, repo_a, repo_b, sha_a, sha_b, snapshot, verdict, is_favorite, created_at, updated_at')
    .order('updated_at', { ascending: false })
    .limit(limit));
}

export async function getComparisonRow(repoA, repoB) {
  return check(await db().from('comparisons')
    .select('id, repo_a, repo_b, sha_a, sha_b, snapshot, verdict, is_favorite, created_at, updated_at')
    .eq('repo_a', repoA).eq('repo_b', repoB).maybeSingle());
}

export async function upsertComparisonRow(userId, row) {
  return check(await db().from('comparisons')
    .upsert({ ...row, user_id: userId, updated_at: new Date().toISOString() }, { onConflict: 'user_id,repo_a,repo_b' })
    .select('id').single());
}

export async function setComparisonVerdict(repoA, repoB, verdict) {
  return check(await db().from('comparisons').update({ verdict }).eq('repo_a', repoA).eq('repo_b', repoB));
}

export async function deleteComparisonRow(id) {
  return check(await db().from('comparisons').delete().eq('id', id));
}
