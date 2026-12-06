import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { listSavedRepos, removeSaved, setFavorite } from '../services/db';
import { friendly } from '../services/errors';
import RepoCard from '../components/repo/RepoCard';
import EmptyState from '../components/ui/EmptyState';
import { Spinner } from '../components/ui/Spinner';

/** Every repo the user has opened. Search, favorites, remove. */
export default function Library() {
  const [items, setItems] = useState(null);
  const [err, setErr] = useState(null);
  const [q, setQ] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  useDocumentTitle('Library');

  useEffect(() => { listSavedRepos().then(setItems).catch(setErr); }, []);

  const shown = useMemo(() => (items || []).filter((s) => {
    if (favOnly && !s.is_favorite) return false;
    const hay = `${s.repo.owner}/${s.repo.name} ${s.repo.description || ''}`.toLowerCase();
    return hay.includes(q.trim().toLowerCase());
  }), [items, q, favOnly]);

  async function fav(s) {
    setItems((list) => list.map((x) => (x.id === s.id ? { ...x, is_favorite: !x.is_favorite } : x)));
    try { await setFavorite(s.id, !s.is_favorite); } catch (e) { setErr(e); }
  }
  async function remove(s) {
    const before = items;
    setItems((list) => list.filter((x) => x.id !== s.id));
    try { await removeSaved(s.id); } catch (e) { setItems(before); setErr(e); }
  }

  return (
    <div className="page">
      <h1 className="page-title">Library</h1>
      <p className="lead">Every repo you've scanned. It saves itself.</p>
      <div className="toolbar">
        <input className="field mono" type="search" placeholder="Search your repos…" aria-label="Search your repos" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn" aria-pressed={favOnly} onClick={() => setFavOnly((f) => !f)}>{favOnly ? '♥ Favorites' : '♡ Favorites'}</button>
      </div>
      {err && <p className="flag r">{friendly(err)}</p>}
      {!items && !err && <Spinner label="Loading…" />}
      {items?.length === 0 && (
        <EmptyState title="Your library is empty" note="it fills up on its own" action={<Link className="btn main" to="/dashboard">Scan a repo</Link>}>
          Every repo you open is saved here so you can come back to it.
        </EmptyState>
      )}
      {items?.length > 0 && shown.length === 0 && <p className="muted">Nothing matches.</p>}
      <div className="repo-grid">{shown.map((s) => <RepoCard key={s.id} saved={s} onFavorite={fav} onRemove={remove} />)}</div>
    </div>
  );
}
