/**
 * AI summaries. The model key never reaches the browser: we call the Supabase Edge Function
 * `summarize-repo`, which checks the user's session, applies a daily limit, caches by commit,
 * and talks to the model.
 */
import { supabase } from './supabase';
import { AppError } from './errors';

const README_MAX = 6000;
const PATHS_MAX = 400;

/**
 * Build the compact context we send. We send structure, not the whole repo:
 * metadata + languages + README excerpt + a sample of paths (top-level first) + manifest files.
 */
export function buildSummaryContext({ repo, languages, readme, paths, manifests }) {
  const sorted = [...paths].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  return {
    description: repo.description || '',
    defaultBranch: repo.default_branch,
    stars: repo.stargazers_count,
    languages: Object.keys(languages || {}).slice(0, 10),
    readme: (readme || '').slice(0, README_MAX),
    totalFiles: paths.length,
    paths: sorted.slice(0, PATHS_MAX),
    manifests, // { 'package.json': '...', ... } each already trimmed
  };
}

/** @returns {Promise<{summary: string, cached: boolean}>} */
export async function summarizeRepo({ owner, name, commitSha, context }) {
  if (!supabase) throw new AppError('config', 'Sign-in is not set up yet, so AI summaries are off.');
  const { data, error } = await supabase.functions.invoke('summarize-repo', {
    body: { owner, name, commitSha, context },
  });
  if (error) {
    let msg = 'The AI is resting. Try again in a bit.';
    try {
      const body = await error.context?.json?.();
      if (body?.error) msg = body.error;
    } catch { /* keep default */ }
    throw new AppError('ai', msg);
  }
  return data;
}
