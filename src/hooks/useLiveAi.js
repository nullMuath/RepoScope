import { useEffect, useState } from 'react';
import { useAuth } from './useAuth';
import { getLocalAiStatus } from '../services/ai';

/**
 * One rule for every AI surface: signed in = real AI, guest = canned demo answers.
 * Exception: a local checkout without Supabase keys has no sign-in, so a local model key unlocks AI there.
 */
export function useLiveAi() {
  const { user, configured } = useAuth();
  const [localAi, setLocalAi] = useState(false);
  useEffect(() => {
    if (configured) return undefined;
    let live = true;
    getLocalAiStatus().then((s) => { if (live) setLocalAi(s.configured); }).catch(() => {});
    return () => { live = false; };
  }, [configured]);
  return Boolean(user) || (!configured && localAi);
}
