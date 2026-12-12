import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { FullPageSpinner } from '../components/ui/Spinner';
import { forgetNext, rememberedNext, safeNext } from '../lib/redirect';

/**
 * GitHub sends people back here. The Supabase client swaps the ?code= for a session on its own
 * (detectSessionInUrl), so we just wait for the user to appear and move on.
 */
export default function AuthCallback() {
  const { user, loading, configured } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [next] = useState(() => safeNext(params.get('next') || rememberedNext()));
  const error = params.get('error_description') || params.get('error');

  useEffect(() => {
    if (error || !configured) { navigate(`/login?error=1&next=${encodeURIComponent(next)}`, { replace: true }); return; }
    if (user) { forgetNext(); navigate(next, { replace: true }); return; }
    if (loading) return;
    // give the code exchange a moment, then give up
    const t = setTimeout(() => navigate(`/login?error=1&next=${encodeURIComponent(next)}`, { replace: true }), 8000);
    return () => clearTimeout(t);
  }, [user, loading, configured, error, next, navigate]);

  return <FullPageSpinner label="Signing you in…" />;
}
