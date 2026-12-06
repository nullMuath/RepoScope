import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

/** True once .env has real Supabase keys. Without them the app still runs (landing, demo, legal pages). */
export const isSupabaseConfigured = Boolean(url && key && !url.includes('your-project'));

export const supabase = isSupabaseConfigured
  ? createClient(url, key, {
      auth: { flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    })
  : null;
