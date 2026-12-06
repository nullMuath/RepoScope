/**
 * Parse anything a user might paste into a repo reference.
 * Accepts: owner/repo, github.com/owner/repo, https://github.com/owner/repo(.git),
 * and .../tree/<branch>/<path>. Returns null if it isn't a repo.
 *
 * @param {string} input
 * @returns {{owner: string, name: string, ref?: string} | null}
 */
export function parseRepoInput(input) {
  if (!input) return null;
  let s = String(input).trim();
  s = s.replace(/^git@github\.com:/i, '');
  s = s.replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '');
  s = s.replace(/[?#].*$/, '').replace(/\/+$/, '');
  const parts = s.split('/');
  if (parts.length < 2) return null;
  const owner = parts[0];
  const name = parts[1].replace(/\.git$/i, '');
  // GitHub rules: owner is alphanumeric + single hyphens (max 39); repo is [A-Za-z0-9._-] (max 100)
  if (!/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(owner)) return null;
  if (!/^[\w.-]{1,100}$/.test(name) || name === '.' || name === '..') return null;
  const out = { owner, name };
  if (parts[2] === 'tree' && parts[3]) out.ref = parts[3];
  return out;
}

/** Human message for the repo input, or '' when valid. */
export function repoInputError(input) {
  if (!String(input || '').trim()) return 'Enter a repository URL first.';
  return parseRepoInput(input) ? '' : 'Use owner/repo or a GitHub link.';
}
