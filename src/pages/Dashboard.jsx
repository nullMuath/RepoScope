import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import RepoInput from '../components/repo/RepoInput';
import RepoCard from '../components/repo/RepoCard';
import { listSavedRepos } from '../services/db';
import { friendly } from '../services/errors';
import { Spinner } from '../components/ui/Spinner';

const EXAMPLES = ['pmndrs/zustand', 'sindresorhus/ky', 'vitejs/vite', 'facebook/react'];

export default function Dashboard() {
  const { displayName } = useAuth();
  const [recent, setRecent] = useState(null);
  const [err, setErr] = useState(null);
  useDocumentTitle('Scan');

  useEffect(() => { listSavedRepos().then((r) => setRecent(r.slice(0, 6))).catch(setErr); }, []);

  return (
    <div className="page">
      <section className="dash-hero">
        <p className="mono muted">Hi, {displayName.split(' ')[0]}</p>
        <h1 className="page-title">Which repo<br /><span className="out">today?</span></h1>
        <RepoInput autoFocus />
        <div className="examples">
          <span className="hand">or try one:</span>
          {EXAMPLES.map((r) => <Link key={r} className="chip" to={`/repo/${r}`}>{r}</Link>)}
        </div>
      </section>

      <section className="block">
        <div className="block-head">
          <h2>Recent</h2>
          <Link className="btn sm" to="/library">Whole library →</Link>
        </div>
        {err && <p className="flag r">{friendly(err)}</p>}
        {!recent && !err && <Spinner label="Loading your library…" />}
        {recent?.length === 0 && <p className="muted">Nothing yet. Scan a repo above and it lands here.</p>}
        {recent?.length > 0 && <div className="repo-grid">{recent.map((s) => <RepoCard key={s.id} saved={s} />)}</div>}
      </section>
    </div>
  );
}
