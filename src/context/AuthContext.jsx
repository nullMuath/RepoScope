import { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, isSupabaseConfigured } from '../services/supabase';
import { setGitHubToken } from '../services/github';
import { getProfile } from '../services/db';

export const AuthContext = createContext(null);

// Supabase does not keep or refresh the GitHub token itself, so we hold it for the browser session only.
const TOKEN_KEY = 'rs_gh_token';

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);

  useEffect(() => {
    setGitHubToken(sessionStorage.getItem(TOKEN_KEY));
    if (!supabase) return;

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (s?.provider_token) {
        sessionStorage.setItem(TOKEN_KEY, s.provider_token);
        setGitHubToken(s.provider_token);
      }
      if (event === 'SIGNED_OUT') {
        sessionStorage.removeItem(TOKEN_KEY);
        setGitHubToken(null);
        setProfile(null);
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const userId = session?.user?.id;
  const refreshProfile = useCallback(async () => {
    if (!userId) return;
    try { setProfile(await getProfile(userId)); } catch { setProfile(null); }
  }, [userId]);
  useEffect(() => { refreshProfile(); }, [refreshProfile]);

  const signInWithGitHub = useCallback(async (next = '/dashboard') => {
    if (!supabase) return;
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
    // read:user only: we never ask for write access to anyone's repos.
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'github', options: { redirectTo, scopes: 'read:user' } });
    if (error) throw error;
  }, []);

  const signOut = useCallback(async () => {
    sessionStorage.removeItem(TOKEN_KEY);
    setGitHubToken(null);
    if (supabase) await supabase.auth.signOut();
  }, []);

  const value = useMemo(() => {
    const meta = session?.user?.user_metadata || {};
    return {
      configured: isSupabaseConfigured,
      loading,
      session,
      user: session?.user ?? null,
      profile,
      displayName: profile?.display_name || meta.full_name || meta.user_name || 'there',
      avatarUrl: profile?.avatar_url || meta.avatar_url || null,
      githubLogin: profile?.github_login || meta.user_name || null,
      hasGitHubToken: Boolean(sessionStorage.getItem(TOKEN_KEY)),
      signInWithGitHub,
      signOut,
      refreshProfile,
    };
  }, [session, profile, loading, signInWithGitHub, signOut, refreshProfile]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
