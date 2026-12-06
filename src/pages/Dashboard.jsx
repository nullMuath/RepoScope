import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useRateLimit } from '../hooks/useRateLimit';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import RepoInput from '../components/repo/RepoInput';
import RepoCard from '../components/repo/RepoCard';
import { listSavedRepos } from '../services/db';
import { listUserRepos } from '../services/github';
import { friendly } from '../services/errors';
import { ago, num } from '../lib/format';
import { Spinner } from '../components/ui/Spinner';

const EXAMPLES = ['pmndrs/zustand', 'sindresorhus/ky', 'vitejs/vite', 'pmndrs/jotai'];

export default function Dashboard() {
  const { displayName, githubLogin } = useAuth();
  const rate = useRateLimit();
  const [saved, setSaved] = useState(null);
  const [myRepos, setMyRepos] = useState(null);
  const [err, setErr] = useState(null);
  useDocumentTitle('Workspace');

  useEffect(() => {
    listSavedRepos().then(setSaved).catch(setErr);
    listUserRepos().then(setMyRepos).catch(() => setMyRepos([]));
  }, []);

  const lastOpened = saved?.[0] || null;
  const recent = useMemo(() => (saved || []).slice(0, 6), [saved]);
  const favCount = useMemo(() => (saved || []).filter((s) => s.is_favorite).length, [saved]);

  return (
    <div className="page">
      {/* Top Workspace Hero + Stats Strip */}
      <section className="ws-hero">
        <div className="ws-hero-main">
          <p className="mono muted">
            Workspace {githubLogin ? `· @${githubLogin}` : ''}
          </p>
          <h1 className="page-title">
            Hey, {displayName.split(' ')[0]}<span className="out">.</span>
          </h1>
          <RepoInput autoFocus />
          <div className="examples">
            <span className="hand">or try one:</span>
            {EXAMPLES.map((r) => (
              <Link key={r} className="chip mono" to={`/repo/${r}?view=graph`}>{r}</Link>
            ))}
          </div>
        </div>

        {/* Workspace Quick Stats + Shortcuts */}
        <aside className="ws-stats">
          <div className="ws-stat-grid mono">
            <div className="ws-stat">
              <span>Library</span>
              <b>{saved ? num(saved.length) : '—'}</b>
            </div>
            <div className="ws-stat">
              <span>Favorites</span>
              <b>{saved ? num(favCount) : '—'}</b>
            </div>
            <div className="ws-stat">
              <span>GitHub API</span>
              <b>{rate?.remaining != null ? num(rate.remaining) : '5,000'}</b>
            </div>
          </div>
          <div className="ws-quick-links">
            <Link className="btn sm ai-btn" to="/explore">✦ Browse Explore</Link>
            <Link className="btn sm" to="/compare">⇄ Compare 2 repos</Link>
          </div>
        </aside>
      </section>

      {/* Continue Where You Left Off */}
      {lastOpened && (
        <section className="ws-continue grain" aria-label="Continue where you left off">
          <span className="stamp">continue</span>
          <div className="ws-continue-info">
            <span className="mono ai-kicker">LAST OPENED · {ago(lastOpened.last_opened_at)}</span>
            <h2>{lastOpened.repo.owner} / {lastOpened.repo.name}</h2>
            {lastOpened.repo.description && <p className="muted">{lastOpened.repo.description}</p>}
          </div>
          <div className="ws-continue-acts">
            <Link className="btn main" to={`/repo/${lastOpened.repo.owner}/${lastOpened.repo.name}?view=graph`}>
              ✦ Open Star Graph
            </Link>
            <Link className="btn" to={`/repo/${lastOpened.repo.owner}/${lastOpened.repo.name}`}>
              Overview
            </Link>
          </div>
        </section>
      )}

      {/* Your Own GitHub Repositories */}
      {myRepos && myRepos.length > 0 && (
        <section className="block">
          <div className="block-head">
            <div>
              <span className="mono ai-kicker">FROM YOUR GITHUB</span>
              <h2>Your Repositories</h2>
            </div>
            <span className="mono muted">Recently updated · click to graph</span>
          </div>
          <div className="myrepo-grid">
            {myRepos.map((r) => (
              <div key={r.id} className="myrepo-card">
                <div className="myrepo-top">
                  <Link className="myrepo-name mono" to={`/repo/${r.full_name}?view=graph`}>
                    {r.name}
                  </Link>
                  {r.private && <span className="mono myrepo-priv">private</span>}
                </div>
                <p className="muted">{r.description || 'No description yet.'}</p>
                <div className="myrepo-foot mono">
                  <span>{r.language || 'Code'}</span>
                  <span>★ {num(r.stargazers_count)}</span>
                  <span>{ago(r.pushed_at)}</span>
                  <Link className="myrepo-go" to={`/repo/${r.full_name}?view=graph`}>Graph →</Link>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recent Scanned Repos */}
      <section className="block">
        <div className="block-head">
          <h2>Recent in Library</h2>
          <Link className="btn sm" to="/library">Whole library →</Link>
        </div>
        {err && <p className="flag r">{friendly(err)}</p>}
        {!saved && !err && <Spinner label="Loading your library…" />}
        {saved?.length === 0 && (
          <p className="muted">
            Nothing yet. Scan a repo above or pick one from <Link to="/explore" style={{ textDecoration: 'underline' }}>Explore</Link>.
          </p>
        )}
        {recent.length > 0 && (
          <div className="repo-grid">
            {recent.map((s) => <RepoCard key={s.id} saved={s} />)}
          </div>
        )}
      </section>
    </div>
  );
}
