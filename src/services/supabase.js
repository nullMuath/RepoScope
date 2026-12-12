import { createClient } from '@supabase/supabase-js';
import { saveGitHubToken } from './github';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

/** True once .env has real Supabase keys. Without them the app still runs (landing, demo, legal pages). */
export const isSupabaseConfigured = Boolean(url && key && !url.includes('your-project'));

/** Split the GitHub token off a saved session. Returns { value, token }. */
function withoutGitHubToken(value) {
  if (!value?.includes('"provider_')) return { value };
  try {
    const { provider_token: token, provider_refresh_token: _unused, ...session } = JSON.parse(value);
    return { value: JSON.stringify(session), token };
  } catch { return { value }; }
}

/**
 * The client library saves the whole session in local storage, GitHub token included, where it would
 * outlive the tab. Keep the session there but move the token to this tab's session storage.
 */
const storage = {
  getItem(k) {
    const raw = localStorage.getItem(k);
    const { value } = withoutGitHubToken(raw);
    if (value !== raw) localStorage.setItem(k, value); // saved by an older version
    return value;
  },
  setItem(k, raw) {
    const { value, token } = withoutGitHubToken(raw);
    if (token) saveGitHubToken(token);
    localStorage.setItem(k, value);
  },
  removeItem: (k) => localStorage.removeItem(k),
};

export const supabase = isSupabaseConfigured
  ? createClient(url, key, {
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storage },
    })
  : null;
