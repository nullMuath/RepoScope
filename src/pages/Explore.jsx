import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useRateLimit } from '../hooks/useRateLimit';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import RepoInput from '../components/repo/RepoInput';
import { listSavedRepos } from '../services/db';
import { listUserRepos, repoPreviewUrl, searchTrendingRepos } from '../services/github';
import { friendly } from '../services/errors';
import { ago, num } from '../lib/format';

const TIMEFRAMES = [
  { id: '24h', label: 'Last 24h', badge: 'breakout', note: 'blowing up today' },
  { id: 'week', label: 'Last week', badge: 'trending', note: 'hottest this week' },
  { id: 'year', label: 'Last year', badge: 'top of year', note: 'biggest of the year' },
  { id: 'all', label: 'All time', badge: 'legend', note: 'all-time legends' },
];

const SORTS = [
  { id: 'trending', label: 'Trending' },
  { id: 'stars', label: 'Most Starred' },
  { id: 'forks', label: 'Most Forked' },
];

const FILTERS = ['All', 'AI & LLM', 'TypeScript', 'Python', 'Rust', 'Go', 'JavaScript', 'Web & UI', 'C++'];

const LANG_DOT = {
  TypeScript: '#6ea8fe',
  JavaScript: '#ffc65c',
  Python: '#4de3a1',
  Rust: '#ff9b71',
  Go: '#5ce1e6',
  'C++': '#ff7a8a',
  C: '#9aa4ff',
  Java: '#ffb347',
  Swift: '#ff8a65',
  Kotlin: '#c79bff',
  CSS: '#c79bff',
  Shell: '#a8f1d2',
};

const TILE_TONES = ['tone-violet', 'tone-sky', 'tone-mint', 'tone-amber'];

/** Fallback showcase if anonymous GitHub Search rate limit (10/min) is temporarily hit. */
const FALLBACK_REPOS = [
  { id: 1, owner: 'deepseek-ai', name: 'DeepSeek-R1', description: 'Open-weight reasoning model pushing the frontier of open AI.', language: 'Python', stars: 89000, forks: 11500, topics: ['ai', 'llm', 'reasoning'], ownerAvatar: 'https://avatars.githubusercontent.com/u/148330874?v=4', pushedAt: new Date().toISOString(), starsPerDay: 240, ageDays: 300 },
  { id: 2, owner: 'ollama', name: 'ollama', description: 'Get up and running with Llama, DeepSeek, Gemma, and other large language models locally.', language: 'Go', stars: 142000, forks: 11900, topics: ['llm', 'local-ai', 'go'], ownerAvatar: 'https://avatars.githubusercontent.com/u/151674099?v=4', pushedAt: new Date().toISOString(), starsPerDay: 190, ageDays: 600 },
  { id: 3, owner: 'shadcn-ui', name: 'ui', description: 'A set of beautifully-designed, accessible components and a code distribution platform.', language: 'TypeScript', stars: 92000, forks: 6400, topics: ['react', 'tailwind', 'ui'], ownerAvatar: 'https://avatars.githubusercontent.com/u/139895814?v=4', pushedAt: new Date().toISOString(), starsPerDay: 110, ageDays: 700 },
  { id: 4, owner: 'vitejs', name: 'vite', description: 'Next generation frontend tooling. It’s fast!', language: 'TypeScript', stars: 75000, forks: 7100, topics: ['build-tool', 'esm', 'hmr'], ownerAvatar: 'https://avatars.githubusercontent.com/u/65625612?v=4', pushedAt: new Date().toISOString(), starsPerDay: 45, ageDays: 1500 },
  { id: 5, owner: 'vercel', name: 'next.js', description: 'The React Framework for the Web.', language: 'JavaScript', stars: 132000, forks: 28500, topics: ['react', 'nextjs', 'fullstack'], ownerAvatar: 'https://avatars.githubusercontent.com/u/14985020?v=4', pushedAt: new Date().toISOString(), starsPerDay: 40, ageDays: 3000 },
  { id: 6, owner: 'pmndrs', name: 'zustand', description: 'Bear necessities for state management in React — try it live in our Demo.', language: 'TypeScript', stars: 59000, forks: 2100, topics: ['react', 'state', 'typescript'], ownerAvatar: 'https://avatars.githubusercontent.com/u/45790596?v=4', pushedAt: new Date().toISOString(), starsPerDay: 30, ageDays: 1900 },
  { id: 7, owner: 'tailwindlabs', name: 'tailwindcss', description: 'A utility-first CSS framework for rapid UI development.', language: 'TypeScript', stars: 89000, forks: 4600, topics: ['css', 'design-system'], ownerAvatar: 'https://avatars.githubusercontent.com/u/67109815?v=4', pushedAt: new Date().toISOString(), starsPerDay: 35, ageDays: 2500 },
  { id: 8, owner: 'honojs', name: 'hono', description: 'Web framework built on Web Standards for Cloudflare Workers, Deno, Bun, and Node.', language: 'TypeScript', stars: 25000, forks: 820, topics: ['edge', 'web', 'typescript'], ownerAvatar: 'https://avatars.githubusercontent.com/u/98495527?v=4', pushedAt: new Date().toISOString(), starsPerDay: 25, ageDays: 900 },
  { id: 9, owner: 'astral-sh', name: 'uv', description: 'An extremely fast Python package and project manager, written in Rust.', language: 'Rust', stars: 56000, forks: 1600, topics: ['python', 'rust', 'packaging'], ownerAvatar: 'https://avatars.githubusercontent.com/u/115962839?v=4', pushedAt: new Date().toISOString(), starsPerDay: 140, ageDays: 400 },
];

function velocityLabel(repo, timeframe) {
  if ((timeframe === '24h' || timeframe === 'week') && repo.starsPerDay >= 10) {
    return `+${num(Math.round(repo.starsPerDay))} ★/day`;
  }
  if (timeframe === 'year' && repo.starsPerDay >= 25) {
    return `+${num(Math.round(repo.starsPerDay))} ★/day`;
  }
  return `★ ${num(repo.stars)}`;
}

/** Right-side framed preview photo (GitHub OpenGraph banner) with RepoScope dark styling & fallback. */
function RepoPhoto({ repo, priority = false }) {
  const [failed, setFailed] = useState(false);
  const src = repoPreviewUrl(repo.owner, repo.name);
  const langColor = LANG_DOT[repo.language] || 'var(--lilac)';

  return (
    <div className={`exp-photo ${failed ? 'exp-photo-fallback' : ''}`}>
      {!failed ? (
        <img
          className="exp-photo-img"
          src={src}
          alt={`${repo.owner}/${repo.name} preview`}
          loading={priority ? 'eager' : 'lazy'}
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="exp-fallback-art" style={{ '--lang-c': langColor }}>
          <span className="mono">{repo.owner} /</span>
          <strong>{repo.name}</strong>
        </div>
      )}
      <div className="exp-photo-tint" aria-hidden="true" />
    </div>
  );
}

function GitHubIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

/**
 * Unified Home / Explore Hub:
 * - Signed in: greeting + quick repo scan + stats + Recents & Your GitHub Repos + Live Trending Bento Mosaic.
 * - Signed out: Explore hero + Live Trending Bento Mosaic.
 */
export default function Explore() {
  const { user, displayName, githubLogin, hasGitHubToken } = useAuth();
  const rate = useRateLimit();
  const [params, setParams] = useSearchParams();

  const rawTime = params.get('t');
  const timeframe = TIMEFRAMES.some((t) => t.id === rawTime) ? rawTime : 'week';
  const rawFilter = params.get('f');
  const filter = FILTERS.includes(rawFilter) ? rawFilter : 'All';
  const rawSort = params.get('s');
  const sort = SORTS.some((s) => s.id === rawSort) ? rawSort : 'trending';
  const urlQ = params.get('q') || '';

  const [searchInput, setSearchInput] = useState(urlQ);
  const [debouncedQ, setDebouncedQ] = useState(urlQ);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [usingFallback, setUsingFallback] = useState(false);

  // Signed-in personal data: Recents + Your GitHub Repos
  const [saved, setSaved] = useState(null);
  const [myRepos, setMyRepos] = useState([]);
  const [showAllMine, setShowAllMine] = useState(false);

  useDocumentTitle(user ? 'Home' : 'Explore');

  useEffect(() => {
    if (!user) {
      setSaved(null);
      setMyRepos([]);
      return;
    }
    listSavedRepos().then(setSaved).catch(() => setSaved([]));
    listUserRepos().then(setMyRepos).catch(() => setMyRepos([]));
  }, [user]);

  const recents = useMemo(() => (saved || []).slice(0, 4), [saved]);
  const favCount = useMemo(() => (saved || []).filter((s) => s.is_favorite).length, [saved]);
  const visibleMyRepos = showAllMine ? myRepos : myRepos.slice(0, 4);

  const updateParam = (patch) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (!v || (k === 'f' && v === 'All') || (k === 's' && v === 'trending')) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };

  useEffect(() => {
    const id = setTimeout(() => {
      setDebouncedQ(searchInput.trim());
    }, 420);
    return () => clearTimeout(id);
  }, [searchInput]);

  useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError('');
    setUsingFallback(false);

    searchTrendingRepos({
      timeframe,
      filter,
      sort,
      query: debouncedQ,
      perPage: 24,
      signal: ac.signal,
    })
      .then((res) => {
        setItems(res);
        setLoading(false);
      })
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        setError(friendly(err));
        setItems(FALLBACK_REPOS);
        setUsingFallback(true);
        setLoading(false);
      });

    return () => ac.abort();
  }, [timeframe, filter, sort, debouncedQ]);

  const linkFor = (r, view = '') => {
    const isDemoRepo = r.owner === 'pmndrs' && r.name === 'zustand';
    if (isDemoRepo && !user) return view === 'graph' ? '/demo?view=graph' : '/demo';
    return `/repo/${r.owner}/${r.name}${view === 'graph' ? '?view=graph' : ''}`;
  };

  const tfMeta = TIMEFRAMES.find((t) => t.id === timeframe) || TIMEFRAMES[1];
  const isHotWindow = timeframe === '24h' || timeframe === 'week';

  return (
    <div className="page exp-page">
      {/* Top Hero: Personalized Scan Hub when signed in, Discovery Hero when signed out */}
      {user ? (
        <section className="ws-hero">
          <div className="ws-hero-main">
            <p className="mono muted">
              Home {githubLogin ? `· @${githubLogin}` : ''}
            </p>
            <h1 className="page-title">
              Hey, {displayName.split(' ')[0]}<span className="out">.</span>
            </h1>
            <RepoInput />
          </div>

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
                <b>{rate?.remaining != null ? num(rate.remaining) : (hasGitHubToken ? '5,000' : '60')}</b>
              </div>
            </div>
            <div className="ws-quick-links">
              <Link className="btn sm" to="/library">Library →</Link>
              <Link className="btn sm" to="/compare">⇄ Compare 2 repos</Link>
            </div>
          </aside>
        </section>
      ) : (
        <header className="exp-hero">
          <div>
            <span className="mono ai-kicker">LIVE GITHUB DISCOVERY</span>
            <h1 className="page-title">Explore<span className="out">.</span></h1>
            <p className="lead">
              Breakout launches, viral repos, and open-source legends — ranked live from GitHub.
            </p>
          </div>
          <div className="exp-guest-note">
            <p className="mono muted">Sign in with GitHub for 5,000 req/hr &amp; AI summaries</p>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link className="btn sm main" to="/demo?view=graph">✦ Try Live Demo</Link>
              <Link className="btn sm" to="/login?next=/explore">Sign in</Link>
            </div>
          </div>
        </header>
      )}

      {/* Signed-in: Recent Repos Strip */}
      {user && recents.length > 0 && (
        <section className="hub-strip" aria-label="Recently opened repositories">
          <div className="hub-strip-head">
            <div>
              <span className="mono ai-kicker">JUMP BACK IN</span>
              <h2>Recent</h2>
            </div>
            <Link className="mono muted hub-strip-all" to="/library">
              All {saved ? num(saved.length) : ''} in Library →
            </Link>
          </div>

          <div className="hub-recents-grid">
            {recents.map((s, idx) => (
              <article key={s.id} className={`hub-recent ${idx === 0 ? 'hub-recent-top' : ''}`}>
                <div className="hub-recent-toprow mono">
                  <span className="muted">{s.repo.owner} /</span>
                  {idx === 0 ? (
                    <span className="hub-pill">last opened</span>
                  ) : (
                    <span className="muted">{ago(s.last_opened_at)}</span>
                  )}
                </div>
                <h3>
                  <Link to={`/repo/${s.repo.owner}/${s.repo.name}?view=graph`}>{s.repo.name}</Link>
                </h3>
                {s.repo.description && <p className="muted">{s.repo.description}</p>}
                <div className="hub-recent-foot">
                  <div className="exp-meta mono">
                    {s.repo.language && (
                      <span className="exp-lang">
                        <i style={{ background: LANG_DOT[s.repo.language] || 'var(--lilac)' }} />
                        {s.repo.language}
                      </span>
                    )}
                    {s.repo.stars != null && <span>★ {num(s.repo.stars)}</span>}
                  </div>
                  <div className="exp-acts">
                    <Link className="btn sm main" to={`/repo/${s.repo.owner}/${s.repo.name}?view=graph`}>✦ Graph</Link>
                    <Link className="btn sm" to={`/repo/${s.repo.owner}/${s.repo.name}`}>Overview</Link>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {/* Signed-in with GitHub: Your Repositories compact strip */}
      {user && myRepos.length > 0 && (
        <section className="hub-strip" aria-label="Your GitHub repositories">
          <div className="hub-strip-head">
            <div>
              <span className="mono ai-kicker">FROM YOUR GITHUB</span>
              <h2>Your Repositories</h2>
            </div>
            {myRepos.length > 4 && (
              <button
                type="button"
                className="btn sm"
                onClick={() => setShowAllMine((v) => !v)}
              >
                {showAllMine ? 'Show fewer' : `Show all (${myRepos.length})`}
              </button>
            )}
          </div>

          <div className="myrepo-grid">
            {visibleMyRepos.map((r) => (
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

      {/* Live Trending & Discovery Section */}
      <section className={user ? 'hub-discover' : 'hub-discover-guest'} aria-label="Trending and popular repositories">
        {user && (
          <div className="hub-strip-head">
            <div>
              <span className="mono ai-kicker">LIVE GITHUB DISCOVERY</span>
              <h2>Trending &amp; Popular</h2>
            </div>
            <span className="hand hub-discover-note">{tfMeta.note}</span>
          </div>
        )}

        {/* Filter Bar: Timeframe + Sort + Search */}
        <div className="exp-bar" aria-label="Trending filters">
          <div className="exp-time-tabs" role="tablist" aria-label="Timeframe">
            {TIMEFRAMES.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={timeframe === t.id}
                className={timeframe === t.id ? 'act' : ''}
                onClick={() => updateParam({ t: t.id })}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="exp-bar-right">
            <div className="exp-sort" role="group" aria-label="Sort order">
              {SORTS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={sort === s.id ? 'act' : ''}
                  onClick={() => updateParam({ s: s.id })}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <form
              className="exp-search-wrap"
              onSubmit={(e) => {
                e.preventDefault();
                setDebouncedQ(searchInput.trim());
                updateParam({ q: searchInput.trim() });
              }}
            >
              <input
                type="search"
                className="field mono exp-search"
                placeholder="Search any topic or repo…"
                aria-label="Search GitHub repositories"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </form>
          </div>
        </div>

        {/* Language & Topic Chips */}
        <div className="exp-cats" role="tablist" aria-label="Language or topic">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              className={`chip ${filter === f ? 'act' : ''}`}
              onClick={() => updateParam({ f })}
            >
              {LANG_DOT[f] && <i className="exp-chip-dot" style={{ background: LANG_DOT[f] }} />}
              {f}
            </button>
          ))}
        </div>

        {/* Rate-limit fallback notice */}
        {usingFallback && error && (
          <div className="flag d exp-notice" role="status">
            <span>{error} Showing popular highlights instead.</span>
            {!user && <Link className="btn sm" to="/login?next=/explore">Sign in for higher limits</Link>}
          </div>
        )}

        {/* Loading Skeletons */}
        {loading && (
          <div className="exp-bento" aria-busy="true" aria-label="Loading trending repositories">
            <div className="exp-skel exp-tile-wide" />
            <div className="exp-skel exp-tile-skel" />
            <div className="exp-skel exp-tile-skel" />
            <div className="exp-skel exp-tile-skel" />
            <div className="exp-skel exp-tile-skel" />
          </div>
        )}

        {/* Empty State */}
        {!loading && items.length === 0 && (
          <div className="empty">
            <h3>No repositories found</h3>
            <p>Try widening the timeframe to Last week or All time, or clearing your search query.</p>
            <button
              type="button"
              className="btn sm"
              onClick={() => { setSearchInput(''); setDebouncedQ(''); updateParam({ t: 'week', f: 'All', s: 'trending', q: '' }); }}
            >
              Reset filters
            </button>
          </div>
        )}

        {/* Asymmetric Bento Tile Mosaic — Repo on LEFT, Framed Photo on RIGHT */}
        {!loading && items.length > 0 && (
          <div className="exp-bento">
            {items.map((r, i) => {
              const isHero = i === 0;
              const isWide = isHero || (i > 0 && i % 5 === 0);
              const tone = TILE_TONES[i % TILE_TONES.length];
              const showHot = isHotWindow && r.starsPerDay >= 15;

              return (
                <article
                  key={r.id || `${r.owner}/${r.name}`}
                  className={`exp-tile grain ${tone} ${isHero ? 'exp-tile-hero' : ''} ${isWide ? 'exp-tile-wide' : ''}`}
                >
                  {isHero && <span className="stamp">{tfMeta.badge}</span>}
                  {!isHero && isWide && <span className="stamp">{r.language || 'featured'}</span>}

                  <div className="exp-tile-left">
                    <div className="exp-id-row">
                      {r.ownerAvatar && (
                        <img className="exp-owner-av" src={r.ownerAvatar} alt="" loading={i < 3 ? 'eager' : 'lazy'} />
                      )}
                      <span className="mono muted exp-owner-txt">{r.owner} /</span>
                      <span className={`exp-vel mono ${showHot ? 'hot' : ''}`}>
                        {showHot && <i className="exp-pulse" aria-hidden="true" />}
                        {velocityLabel(r, timeframe)}
                      </span>
                      {isHero && <span className="hand exp-spot-note">{tfMeta.note}</span>}
                    </div>

                    {isHero ? (
                      <h2><Link to={linkFor(r, 'graph')}>{r.name}</Link></h2>
                    ) : (
                      <h3><Link to={linkFor(r, 'graph')}>{r.name}</Link></h3>
                    )}

                    <p className={isHero ? 'exp-spot-desc' : 'exp-vibe'}>
                      {r.description || 'Explore this repository’s architecture, file tree, and AI summary.'}
                    </p>

                    {r.topics?.length > 0 && (
                      <div className="exp-topics mono">
                        {r.topics.slice(0, isWide ? 4 : 3).map((t) => (
                          <button
                            key={t}
                            type="button"
                            className="exp-topic"
                            onClick={() => { setSearchInput(t); setDebouncedQ(t); }}
                          >
                            #{t}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="exp-tile-foot">
                      <div className="exp-meta mono">
                        {r.language && (
                          <span className="exp-lang">
                            <i style={{ background: LANG_DOT[r.language] || 'var(--lilac)' }} />
                            {r.language}
                          </span>
                        )}
                        <span>★ {num(r.stars)}</span>
                        <span>⑂ {num(r.forks)}</span>
                        {isWide && r.pushedAt && <span className="muted">{ago(r.pushedAt)}</span>}
                      </div>

                      <div className="exp-acts">
                        <Link className={`btn ${isHero ? 'main' : 'sm main'}`} to={linkFor(r, 'graph')}>
                          ✦ {isHero ? 'Open Star Graph' : 'Graph'}
                        </Link>
                        <Link className={`btn ${isHero ? '' : 'sm'}`} to={linkFor(r)}>Overview</Link>
                        <a
                          className={`btn ${isHero ? '' : 'sm'} exp-gh`}
                          href={`https://github.com/${r.owner}/${r.name}`}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`View ${r.owner}/${r.name} on GitHub`}
                        >
                          <GitHubIcon />
                          {isHero ? ' GitHub ↗' : ' ↗'}
                        </a>
                      </div>
                    </div>
                  </div>

                  <Link
                    className="exp-tile-right"
                    to={linkFor(r, 'graph')}
                    aria-label={`Inspect ${r.owner}/${r.name}`}
                  >
                    <RepoPhoto repo={r} priority={i < 3} />
                  </Link>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
