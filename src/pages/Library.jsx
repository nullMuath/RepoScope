import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { listSavedRepos, removeSaved, setFavorite } from '../services/db';
import { friendly } from '../services/errors';
import RepoCard from '../components/repo/RepoCard';
import ComparisonList from '../components/compare/ComparisonList';
import { deleteComparison, listComparisons } from '../lib/compareStore';
import { useAuth } from '../hooks/useAuth';
import EmptyState from '../components/ui/EmptyState';
import { Spinner } from '../components/ui/Spinner';

/** Every repo the user has opened and every comparison they've run. Search, favorites, remove. */
export default function Library() {
  const [items, setItems] = useState(null);
  const [err, setErr] = useState(null);
  const [q, setQ] = useState('');
  const [favOnly, setFavOnly] = useState(false);
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'comparisons' ? 'comparisons' : 'repos';
  const [comparisons, setComparisons] = useState(null);
  const { user } = useAuth();
  useDocumentTitle('Library');

  useEffect(() => { listSavedRepos().then(setItems).catch(setErr); }, []);
  useEffect(() => { listComparisons(user).then(setComparisons).catch(() => setComparisons([])); }, [user]);

  const shownCmp = useMemo(() => (comparisons || []).filter((c) => {
    const hay = `${c.repo_a} ${c.repo_b} ${c.verdict?.verdict || ''}`.toLowerCase();
    return hay.includes(q.trim().toLowerCase());
  }), [comparisons, q]);

  async function removeCmp(item) {
    const before = comparisons;
    setComparisons((list) => list.filter((x) => x.id !== item.id));
    try { await deleteComparison(user, item); } catch (e) { setComparisons(before); setErr(e); }
  }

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
      <p className="lead">Every repo you've scanned and every matchup you've run. It saves itself.</p>
      <nav className="lib-tabs" role="tablist" aria-label="Library sections">
        <button role="tab" aria-selected={tab === 'repos'} className={tab === 'repos' ? 'act' : ''} onClick={() => setParams({})}>
          Repos {items && <span className="mono muted">{items.length}</span>}
        </button>
        <button role="tab" aria-selected={tab === 'comparisons'} className={tab === 'comparisons' ? 'act' : ''} onClick={() => setParams({ tab: 'comparisons' })}>
          Comparisons {comparisons && <span className="mono muted">{comparisons.length}</span>}
        </button>
      </nav>
      <div className="toolbar">
        <input className="field mono" type="search" placeholder={tab === 'repos' ? 'Search your repos…' : 'Search your comparisons…'} aria-label="Search your library" value={q} onChange={(e) => setQ(e.target.value)} />
        {tab === 'repos'
          ? <button className="btn" aria-pressed={favOnly} onClick={() => setFavOnly((f) => !f)}>{favOnly ? '♥ Favorites' : '♡ Favorites'}</button>
          : <Link className="btn" to="/compare">+ New comparison</Link>}
      </div>
      {err && <p className="flag r">{friendly(err)}</p>}

      {tab === 'repos' && (
        <>
          {!items && !err && <Spinner label="Loading…" />}
          {items?.length === 0 && (
            <EmptyState title="Your library is empty" note="it fills up on its own" action={<Link className="btn main" to="/dashboard">Scan a repo</Link>}>
              Every repo you open is saved here so you can come back to it.
            </EmptyState>
          )}
          {items?.length > 0 && shown.length === 0 && <p className="muted">Nothing matches.</p>}
          <div className="repo-grid">{shown.map((s) => <RepoCard key={s.id} saved={s} onFavorite={fav} onRemove={remove} />)}</div>
        </>
      )}

      {tab === 'comparisons' && (
        <>
          {!comparisons && <Spinner label="Loading…" />}
          {comparisons?.length === 0 && (
            <EmptyState title="No comparisons yet" note="they save themselves too" action={<Link className="btn main" to="/compare">Compare two repos</Link>}>
              Every head-to-head you run is kept here with its verdict.
            </EmptyState>
          )}
          {comparisons?.length > 0 && shownCmp.length === 0 && <p className="muted">Nothing matches.</p>}
          {shownCmp.length > 0 && <ComparisonList items={shownCmp} onRemove={removeCmp} />}
        </>
      )}
    </div>
  );
}
