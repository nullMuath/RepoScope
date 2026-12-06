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
  const { display_name, bio } = patch; // role is never sent from the client
  return check(await db().from('profiles').update({ display_name, bio }).eq('id', userId).select().single());
}

/* ---------- repos (shared cache of GitHub metadata) ---------- */
async function upsertRepo(meta) {
  const row = {
    owner: meta.owner.login,
    name: meta.name,
    description: meta.description,
    default_branch: meta.default_branch,
    stars: meta.stargazers_count,
    forks: meta.forks_count,
    language: meta.language,
    html_url: meta.html_url,
    is_private: meta.private,
    updated_at: new Date().toISOString(),
  };
  return check(await db().from('repos').upsert(row, { onConflict: 'owner,name' }).select('id').single());
}

/* ---------- library (saved_repos) ---------- */

/** Add a repo to the user's library, or bump it to the top if it's already there. */
export async function saveRepo(userId, meta) {
  const { id: repo_id } = await upsertRepo(meta);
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
