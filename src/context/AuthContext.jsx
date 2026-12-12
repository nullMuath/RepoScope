import { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import { supabase, isSupabaseConfigured } from '../services/supabase';
import { hasGitHubToken, saveGitHubToken } from '../services/github';
import { deleteOwnAccount, getProfile } from '../services/db';
import { AppError } from '../services/errors';
import { clearDeviceData } from '../lib/deviceData';
import { rememberNext } from '../lib/redirect';

export const AuthContext = createContext(null);

// read:user: public profile and public repos only. We never ask for write access.
const SCOPES = 'read:user';

function requireSupabase() {
  if (!supabase) throw new AppError('config', 'Supabase is not configured yet. Add your keys to .env.');
  return supabase;
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [isRecovery, setIsRecovery] = useState(false);

  useEffect(() => {
    if (!supabase) return undefined;
    let current = null; // whose data is in memory

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      const next = s?.user?.id || null;
      if (current && next !== current) {
        // signed out or switched account, maybe in another tab: start clean, in storage and in memory
        clearDeviceData();
        saveGitHubToken(null);
        if (s?.provider_token) saveGitHubToken(s.provider_token); // the new account's
        window.location.replace('/');
        return;
      }
      current = next;
      if (s?.provider_token) saveGitHubToken(s.provider_token);
      setSession(s);
      if (event === 'PASSWORD_RECOVERY') {
        setIsRecovery(true);
      }
      if (event === 'SIGNED_OUT') {
        saveGitHubToken(null);
        setProfile(null);
        setIsRecovery(false);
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
    const client = requireSupabase();
    rememberNext(next);
    const options = { redirectTo: `${window.location.origin}/auth/callback`, scopes: SCOPES };
    const { data } = await client.auth.getUser().catch(() => ({ data: null }));
    // signed in with email only: add GitHub to this account instead of switching to another one
    const link = data?.user && !data.user.identities?.some((i) => i.provider === 'github');
    const { error } = await (link
      ? client.auth.linkIdentity({ provider: 'github', options })
      : client.auth.signInWithOAuth({ provider: 'github', options }));
    if (error) throw error;
  }, []);

  const signInWithEmail = useCallback(async (email, password) => {
    const client = requireSupabase();
    const { data, error } = await client.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
    return data;
  }, []);

  const signUpWithEmail = useCallback(async ({ email, password, displayName }) => {
    const client = requireSupabase();
    const redirectTo = `${window.location.origin}/auth/callback?next=/dashboard`;
    const { data, error } = await client.auth.signUp({
      email: email.trim(),
      password,
      options: {
        emailRedirectTo: redirectTo,
        data: { full_name: displayName?.trim() || email.trim().split('@')[0] },
      },
    });
    if (error) throw error;
    return data;
  }, []);

  const resetPassword = useCallback(async (email) => {
    const client = requireSupabase();
    const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent('/profile?tab=security&recovery=1')}`;
    const { error } = await client.auth.resetPasswordForEmail(email.trim(), { redirectTo });
    if (error) throw error;
  }, []);

  const updateEmail = useCallback(async (email) => {
    const client = requireSupabase();
    const emailRedirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent('/profile?tab=security')}`;
    const { data, error } = await client.auth.updateUser({ email: email.trim() }, { emailRedirectTo });
    if (error) throw error;
    return data;
  }, []);

  const updatePassword = useCallback(async (password) => {
    const client = requireSupabase();
    const { data, error } = await client.auth.updateUser({ password });
    if (error) throw error;
    setIsRecovery(false);
    return data;
  }, []);

  const linkGitHub = useCallback(async () => {
    const client = requireSupabase();
    rememberNext('/profile?tab=security');
    const { error } = await client.auth.linkIdentity({ provider: 'github', options: { redirectTo: `${window.location.origin}/auth/callback`, scopes: SCOPES } });
    if (error) throw error;
  }, []);

  const unlinkIdentity = useCallback(async (identity) => {
    const client = requireSupabase();
    const { error } = await client.auth.unlinkIdentity(identity);
    if (error) throw error;
    const { data } = await client.auth.getUser();
    if (data?.user) setSession((prev) => (prev ? { ...prev, user: data.user } : prev));
  }, []);

  const signOut = useCallback(async () => {
    saveGitHubToken(null);
    if (supabase) await supabase.auth.signOut({ scope: 'local' });
    clearDeviceData();
  }, []);

  const signOutAll = useCallback(async () => {
    saveGitHubToken(null);
    if (supabase) await supabase.auth.signOut({ scope: 'global' });
    clearDeviceData();
  }, []);

  const deleteAccount = useCallback(async () => {
    await deleteOwnAccount(userId);
    saveGitHubToken(null);
    if (supabase) {
      try { await supabase.auth.signOut({ scope: 'local' }); } catch { /* user already deleted */ }
    }
    clearDeviceData();
    setSession(null);
    setProfile(null);
  }, [userId]);

  const value = useMemo(() => {
    const user = session?.user ?? null;
    const meta = user?.user_metadata || {};
    const identities = user?.identities || [];
    const providers = Array.from(new Set([
      ...(user?.app_metadata?.providers || []),
      ...identities.map((i) => i.provider),
    ].filter(Boolean)));
    const emailFallback = user?.email ? user.email.split('@')[0] : null;
    return {
      configured: isSupabaseConfigured,
      loading,
      session,
      user,
      profile,
      email: user?.email || null,
      identities,
      providers,
      isRecovery,
      displayName: profile?.display_name || meta.full_name || meta.user_name || emailFallback || 'there',
      avatarUrl: profile?.avatar_url || meta.avatar_url || null,
      githubLogin: profile?.github_login || meta.user_name || null,
      hasGitHubToken: hasGitHubToken(),
      signInWithGitHub,
      signInWithEmail,
      signUpWithEmail,
      resetPassword,
      updateEmail,
      updatePassword,
      linkGitHub,
      unlinkIdentity,
      signOut,
      signOutAll,
      deleteAccount,
      refreshProfile,
    };
  }, [
    session,
    profile,
    loading,
    isRecovery,
    signInWithGitHub,
    signInWithEmail,
    signUpWithEmail,
    resetPassword,
    updateEmail,
    updatePassword,
    linkGitHub,
    unlinkIdentity,
    signOut,
    signOutAll,
    deleteAccount,
    refreshProfile,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
