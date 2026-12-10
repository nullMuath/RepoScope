import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import GitHubButton from '../components/auth/GitHubButton';
import { FullPageSpinner } from '../components/ui/Spinner';
import { friendly } from '../services/errors';
import { getLocalAiStatus } from '../services/ai';

/** Only allow same-site paths in ?next= so the login can't be used to bounce people elsewhere. */
export function safeNext(next) {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard';
}

export function passwordScore(pw) {
  if (!pw) return { score: 0, label: '' };
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (pw.length >= 12) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score += 1;
  const labels = ['', 'Weak', 'Fair', 'Good', 'Strong'];
  return { score, label: labels[score] };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Login() {
  const { user, loading, configured, signInWithEmail, signUpWithEmail, resetPassword } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get('next'));
  const failed = params.get('error');
  const initialMode = params.get('mode') === 'signup' ? 'signup' : params.get('mode') === 'reset' ? 'reset' : 'signin';

  const [mode, setMode] = useState(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [localAi, setLocalAi] = useState({ configured: false, model: '' });

  useEffect(() => {
    if (!configured) getLocalAiStatus().then(setLocalAi).catch(() => {});
  }, [configured]);

  useDocumentTitle(mode === 'signup' ? 'Create account' : mode === 'reset' ? 'Reset password' : 'Sign in');

  if (loading) return <FullPageSpinner />;
  if (user) return <Navigate to={next} replace />;

  const strength = passwordScore(password);

  function switchMode(nextMode) {
    setMode(nextMode);
    setErr('');
    setInfo('');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setErr('');
    setInfo('');

    const cleanEmail = email.trim();
    if (!EMAIL_RE.test(cleanEmail)) {
      setErr('Enter a valid email address.');
      return;
    }

    if (mode === 'reset') {
      setBusy(true);
      try {
        await resetPassword(cleanEmail);
        setInfo(`Password reset link sent to ${cleanEmail}. Check your inbox.`);
      } catch (ex) {
        setErr(friendly(ex));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (password.length < 8) {
      setErr('Password must be at least 8 characters.');
      return;
    }

    if (mode === 'signup') {
      if (!name.trim()) {
        setErr('Enter your display name.');
        return;
      }
      if (password !== confirm) {
        setErr('Passwords do not match.');
        return;
      }
    }

    setBusy(true);
    try {
      if (mode === 'signin') {
        await signInWithEmail(cleanEmail, password);
        navigate(next, { replace: true });
      } else {
        const res = await signUpWithEmail({ email: cleanEmail, password, displayName: name });
        if (res?.session) {
          navigate(next, { replace: true });
        } else {
          setInfo(`Account created! Check ${cleanEmail} to confirm your email, then sign in.`);
          setMode('signin');
          setPassword('');
          setConfirm('');
        }
      }
    } catch (ex) {
      setErr(friendly(ex));
    } finally {
      setBusy(false);
    }
  }

  const stamp = mode === 'signup' ? 'new account' : mode === 'reset' ? 'recovery' : 'sign in';
  const heading = mode === 'signup' ? 'Create account' : mode === 'reset' ? 'Reset password' : 'Welcome back';

  return (
    <div className="auth-page">
      <div className="aurora-lite" aria-hidden="true" />
      <Link className="logo auth-logo" to="/"><i />RepoScope</Link>
      <div className="auth-card grain">
        <span className="stamp">{stamp}</span>
        <h1>{heading}<span className="out">.</span></h1>
        <p className="lead">
          {mode === 'reset'
            ? 'Enter the email on your account and we’ll send a reset link.'
            : 'Scan repos, save a library, and unlock AI summaries.'}
        </p>

        {failed && <p className="flag r" role="alert">Sign-in didn't finish. Please try again.</p>}
        {err && <p className="flag r" role="alert">{err}</p>}
        {info && <p className="flag o" role="status">{info}</p>}

        {!configured ? (
          <div className="auth-setup">
            <div className="flag d">
              Sign-in needs Supabase keys. Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to <code>.env</code> to enable GitHub &amp; email accounts.
            </div>
            {localAi.configured && (
              <div className="flag o">
                ✦ Local Gemini AI (<code>{localAi.model}</code>) is active from <code>.env</code> — live AI already works in the <Link to="/demo">Demo Explorer →</Link>
              </div>
            )}
          </div>
        ) : (
          <>
            {mode !== 'reset' && (
              <>
                <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'signin'}
                    className={mode === 'signin' ? 'act' : ''}
                    onClick={() => switchMode('signin')}
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'signup'}
                    className={mode === 'signup' ? 'act' : ''}
                    onClick={() => switchMode('signup')}
                  >
                    Create account
                  </button>
                </div>

                <GitHubButton next={next} />

                <div className="auth-divider mono" aria-hidden="true">
                  <span>or continue with email</span>
                </div>
              </>
            )}

            <form className="auth-form" onSubmit={handleSubmit} noValidate>
              {mode === 'signup' && (
                <label>
                  <span className="mono">Display name</span>
                  <input
                    className="field"
                    type="text"
                    autoComplete="name"
                    placeholder="Alex Rivera"
                    maxLength={60}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={busy}
                  />
                </label>
              )}

              <label>
                <span className="mono">Email</span>
                <input
                  className="field"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  disabled={busy}
                />
              </label>

              {mode !== 'reset' && (
                <label>
                  <span className="mono auth-pw-head">
                    <span>Password</span>
                    {mode === 'signin' && (
                      <button type="button" className="auth-link mono" onClick={() => switchMode('reset')}>
                        Forgot password?
                      </button>
                    )}
                  </span>
                  <div className="pw-wrap">
                    <input
                      className="field"
                      type={showPw ? 'text' : 'password'}
                      autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                      placeholder={mode === 'signup' ? 'At least 8 characters' : '••••••••'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      disabled={busy}
                    />
                    <button
                      type="button"
                      className="pw-toggle mono"
                      onClick={() => setShowPw((s) => !s)}
                      aria-label={showPw ? 'Hide password' : 'Show password'}
                    >
                      {showPw ? 'Hide' : 'Show'}
                    </button>
                  </div>
                  {mode === 'signup' && password && (
                    <div className="pw-feedback" aria-live="polite">
                      <div className="pw-meter">
                        <div className="pw-bars">
                          {[1, 2, 3, 4].map((n) => (
                            <i key={n} className={n <= strength.score ? `on s-${strength.score}` : ''} />
                          ))}
                        </div>
                        <span className="mono muted">{strength.label}</span>
                      </div>
                      <div className="pw-checks mono">
                        <span className={password.length >= 8 ? 'ok' : ''}>8+ chars</span>
                        <span className={/[A-Z]/.test(password) && /[a-z]/.test(password) ? 'ok' : ''}>upper &amp; lower</span>
                        <span className={/\d/.test(password) ? 'ok' : ''}>number</span>
                        <span className={/[^A-Za-z0-9]/.test(password) ? 'ok' : ''}>symbol</span>
                      </div>
                    </div>
                  )}
                </label>
              )}

              {mode === 'signup' && (
                <label>
                  <span className="mono">Confirm password</span>
                  <input
                    className="field"
                    type={showPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Repeat your password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    disabled={busy}
                  />
                </label>
              )}

              <button className="btn main auth-submit" type="submit" disabled={busy}>
                {busy && <span className="spin" />}
                {mode === 'signin' ? 'Sign in with email' : mode === 'signup' ? 'Create account' : 'Send reset link'}
              </button>

              {mode === 'reset' && (
                <button type="button" className="auth-link mono" onClick={() => switchMode('signin')}>
                  ← Back to sign in
                </button>
              )}
            </form>
          </>
        )}

        <p className="mono fine">
          GitHub sign-in only asks for your public profile — never write access to your repos.
          By continuing you agree to the <Link to="/terms">Terms</Link> and <Link to="/privacy">Privacy policy</Link>.
        </p>
        <p className="hand auth-aside">{mode === 'signup' ? 'takes 10 seconds' : 'github or email'}</p>
      </div>
      <Link className="mono auth-back" to="/demo">or just look at the demo →</Link>
    </div>
  );
}
