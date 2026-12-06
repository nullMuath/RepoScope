import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import GitHubButton from '../components/auth/GitHubButton';
import { FullPageSpinner } from '../components/ui/Spinner';

/** Only allow same-site paths in ?next= so the login can't be used to bounce people elsewhere. */
export function safeNext(next) {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/dashboard';
}

export default function Login() {
  const { user, loading, configured } = useAuth();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const failed = params.get('error');
  useDocumentTitle('Sign in');

  if (loading) return <FullPageSpinner />;
  if (user) return <Navigate to={next} replace />;

  return (
    <div className="auth-page">
      <div className="aurora-lite" aria-hidden="true" />
      <Link className="logo auth-logo" to="/"><i />RepoScope</Link>
      <div className="auth-card grain">
        <span className="stamp">sign in</span>
        <h1>Welcome back<span className="out">.</span></h1>
        <p className="lead">Sign in with GitHub to scan repos, keep a library, and get AI summaries.</p>
        {failed && <p className="flag r" role="alert">Sign-in didn't finish. Please try again.</p>}
        {configured ? (
          <GitHubButton next={next} />
        ) : (
          <div className="flag d">
            Sign-in isn't set up on this copy yet. Add <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to <code>.env</code>.
          </div>
        )}
        <p className="mono fine">
          We only ask GitHub for your public profile. We never get write access to your repos.
          By continuing you agree to the <Link to="/terms">Terms</Link> and <Link to="/privacy">Privacy policy</Link>.
        </p>
        <p className="hand auth-aside">no password to forget</p>
      </div>
      <Link className="mono auth-back" to="/demo">or just look at the demo →</Link>
    </div>
  );
}
