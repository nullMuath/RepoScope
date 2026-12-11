import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useLiveAi } from '../hooks/useLiveAi';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { parseRepoInput } from '../lib/validators';
import {
  compareUrl,
  deleteComparison,
  derive,
  getComparison,
  listComparisons,
  parseCompareSplat,
  quickVerdict,
  saveComparison,
  saveVerdict,
  scanRepo,
  scoreboard,
} from '../lib/compare';
import { compareRepos } from '../services/ai';
import { getBranch, getRepo, searchRepos } from '../services/github';
import { listSavedRepos } from '../services/db';
import { friendly } from '../services/errors';
import { ago } from '../lib/format';
import LanguageBar from '../components/repo/LanguageBar';
import RepoPicker from '../components/compare/RepoPicker';
import ScanProgress from '../components/compare/ScanProgress';
import Scoreboard from '../components/compare/Scoreboard';
import VerdictCard from '../components/compare/VerdictCard';
import CompareChat from '../components/compare/CompareChat';
import ComparisonList from '../components/compare/ComparisonList';

const PRESETS = [
  { label: 'Zustand vs Jotai', a: 'pmndrs/zustand', b: 'pmndrs/jotai' },
  { label: 'Ky vs Axios', a: 'sindresorhus/ky', b: 'axios/axios' },
  { label: 'Preact vs Solid', a: 'preactjs/preact', b: 'solidjs/solid' },
  { label: 'Vite vs Parcel', a: 'vitejs/vite', b: 'parcel-bundler/parcel' },
];

const GENERIC_TOPICS = /^(javascript|typescript|js|ts|react|reactjs|react-hooks|hooks|vue|vuejs|nodejs|node|python|go|golang|rust|java|hacktoberfest|library|framework|npm|frontend|backend|web|open-source|opensource|awesome|cli)$/i;

/** The topic most likely to find real alternatives: specific, ideally hyphenated, not a framework prefix. */
function pickTopic(topics) {
  const score = (t) => (t.includes('-') ? 2 : 0) - (/^(react|vue|node|angular|svelte)-/i.test(t) ? 3 : 0);
  return topics.filter((t) => !GENERIC_TOPICS.test(t)).sort((x, y) => score(y) - score(x))[0] || null;
}

/** Numbers only, for the AI prompt. */
function aiMetrics(side) {
  const d = derive(side);
  const keys = ['stars', 'forks', 'watchers', 'openIssues', 'lastPushDays', 'ageYears', 'issuesPer1k', 'sourceFiles', 'lines', 'importsPerFile', 'deadPct', 'linesPerFile'];
  return Object.fromEntries(keys.map((k) => [k, d[k]]).filter(([, v]) => typeof v === 'number'));
}

export default function Compare() {
  const { user, loading: authLoading } = useAuth();
  const params = useParams();
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();

  const pair = parseCompareSplat(params['*']);
  const pairKey = pair ? `${pair.a}...${pair.b}`.toLowerCase() : '';
  const prefill = parseRepoInput(search.get('a'));
  const prefillA = !pair && prefill ? `${prefill.owner}/${prefill.name}` : null;

  const [sel, setSel] = useState({ a: pair?.a || prefillA, b: pair?.b || null });
  useEffect(() => { setSel({ a: pair?.a || prefillA, b: pair?.b || null }); }, [pairKey, prefillA]); // eslint-disable-line react-hooks/exhaustive-deps

  useDocumentTitle(pair ? `${pair.a.split('/')[1]} vs ${pair.b.split('/')[1]}` : 'Compare');

  /* ---------- side data: library, history, similar, AI availability ---------- */
  const [library, setLibrary] = useState([]);
  const [history, setHistory] = useState(null);
  const [similar, setSimilar] = useState([]);
  const canAi = useLiveAi();
  const canAiRef = useRef(canAi);
  canAiRef.current = canAi;

  useEffect(() => {
    if (!user) { setLibrary([]); return; }
    listSavedRepos()
      .then((rows) => setLibrary(rows.map((s) => ({
        fullName: `${s.repo.owner}/${s.repo.name}`,
        description: s.repo.description,
        stars: s.repo.stars,
        avatar: `https://github.com/${s.repo.owner}.png?size=40`,
      }))))
      .catch(() => setLibrary([]));
  }, [user]);

  const refreshHistory = useCallback(() => {
    listComparisons(user).then(setHistory).catch(() => setHistory([]));
  }, [user]);
  useEffect(() => { if (!authLoading) refreshHistory(); }, [authLoading, refreshHistory]);

  // "Similar to A" suggestions from A's main topic (or language as a fallback)
  useEffect(() => {
    if (!sel.a || sel.b) { setSimilar([]); return undefined; }
    const parsed = parseRepoInput(sel.a);
    if (!parsed) return undefined;
    const ac = new AbortController();
    getRepo(parsed.owner, parsed.name, { signal: ac.signal })
      .then((repo) => {
        const topic = pickTopic(repo.topics || []);
        const lang = repo.language ? ` language:"${repo.language}"` : '';
        const q = topic ? `topic:${topic}${lang}` : repo.language ? `language:"${repo.language}" stars:>2000` : null;
        if (!q) return [];
        return searchRepos(q, { perPage: 10, sort: 'stars', signal: ac.signal });
      })
      .then((items) => setSimilar((items || []).filter((r) => r.fullName.toLowerCase() !== sel.a.toLowerCase())))
      .catch(() => setSimilar([]));
    return () => ac.abort();
  }, [sel.a, sel.b]);

  /* ---------- running a comparison ---------- */
  const [status, setStatus] = useState('idle'); // idle | scanning | ready | error
  const [error, setError] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [progress, setProgress] = useState({});
  const [source, setSource] = useState('fresh');
  const [stale, setStale] = useState(false);
  const [verdict, setVerdict] = useState(null);
  const [aiStatus, setAiStatus] = useState('idle'); // idle | loading | ready | error | locked
  const [aiError, setAiError] = useState(null);
  const [rerun, setRerun] = useState(0);
  const [copied, setCopied] = useState(false);
  const forceRef = useRef(false);
  const aiCtxRef = useRef(null);
  const savedRef = useRef(Promise.resolve());
  const runRef = useRef(0);

  const runAi = useCallback(async (snap, runId) => {
    if (!aiCtxRef.current) return;
    if (!canAiRef.current) { setAiStatus('locked'); return; }
    setAiStatus('loading');
    setAiError(null);
    try {
      const res = await compareRepos({
        a: snap.a,
        b: snap.b,
        sides: aiCtxRef.current,
        metrics: { a: aiMetrics(snap.a), b: aiMetrics(snap.b) },
      });
      if (runId !== runRef.current) return;
      if (!res?.verdict?.verdict) throw new Error('The AI returned an empty verdict. Try again.');
      setVerdict(res.verdict);
      setAiStatus('ready');
      await savedRef.current.catch(() => {});
      saveVerdict(user, snap.a.key, snap.b.key, res.verdict).then(refreshHistory).catch(() => {});
    } catch (e) {
      if (runId !== runRef.current) return;
      setAiStatus('error');
      setAiError(e?.kind ? friendly(e) : e?.message || 'The AI is resting. Try again in a bit.');
    }
  }, [user, refreshHistory]);

  useEffect(() => {
    if (authLoading) return undefined;
    if (!pair) {
      runRef.current += 1;
      setStatus('idle');
      setSnapshot(null);
      setVerdict(null);
      return undefined;
    }
    const runId = ++runRef.current;
    const ac = new AbortController();
    const force = forceRef.current;
    forceRef.current = false;

    (async () => {
      setError(null);
      setStale(false);
      setAiError(null);

      if (!force) {
        const saved = await getComparison(user, pair.a, pair.b).catch(() => null);
        if (runId !== runRef.current) return;
        if (saved?.snapshot?.a && saved?.snapshot?.b) {
          const snap = saved.snapshot;
          aiCtxRef.current = null;
          setSnapshot(snap);
          setVerdict(saved.verdict || null);
          setAiStatus(saved.verdict ? 'ready' : canAiRef.current ? 'idle' : 'locked');
          setSource('saved');
          setStatus('ready');
          // flag when either repo has moved on since the snapshot
          Promise.all([snap.a, snap.b].map((s) => getBranch(s.owner, s.name, s.defaultBranch, { signal: ac.signal })))
            .then(([ba, bb]) => {
              if (runId === runRef.current) setStale(ba.commitSha !== snap.a.commitSha || bb.commitSha !== snap.b.commitSha);
            })
            .catch(() => {});
          return;
        }
      }

      setStatus('scanning');
      setSnapshot(null);
      setVerdict(null);
      setAiStatus('idle');
      setProgress({ a: { step: 'meta' }, b: { step: 'meta' } });
      try {
        const [ra, rb] = await Promise.all([
          scanRepo(pair.a, { signal: ac.signal, onStep: (p) => runId === runRef.current && setProgress((s) => ({ ...s, a: p })) }),
          scanRepo(pair.b, { signal: ac.signal, onStep: (p) => runId === runRef.current && setProgress((s) => ({ ...s, b: p })) }),
        ]);
        if (runId !== runRef.current) return;
        if (ra.snapshot.key === rb.snapshot.key) throw new Error('Pick two different repos.');
        const snap = { a: ra.snapshot, b: rb.snapshot, at: new Date().toISOString() };
        aiCtxRef.current = ra.aiContext && rb.aiContext ? [ra.aiContext, rb.aiContext] : null;
        setSnapshot(snap);
        setSource('fresh');
        setStatus('ready');
        savedRef.current = saveComparison(user, { snapshot: snap });
        savedRef.current.then(refreshHistory).catch(() => {});
        if (canAiRef.current && aiCtxRef.current) runAi(snap, runId);
        else if (canAiRef.current) {
          setAiError("Couldn't read enough of the repos for a verdict.");
          setAiStatus('error');
        } else setAiStatus('locked');
      } catch (e) {
        if (e?.name === 'AbortError' || runId !== runRef.current) return;
        setError(e);
        setStatus('error');
      }
    })();

    return () => ac.abort();
  }, [pairKey, authLoading, rerun]); // eslint-disable-line react-hooks/exhaustive-deps

  function onPick(picked) {
    // a lone B slides into A so the URL always has a first repo
    const next = !picked.a && picked.b ? { a: picked.b, b: null } : picked;
    setSel(next);
    if (next.a && next.b) navigate(compareUrl(next.a, next.b));
    else if (pair || prefillA !== next.a) navigate(compareUrl(next.a, null), { replace: !pair });
  }

  function rescan() {
    forceRef.current = true;
    setRerun((n) => n + 1);
  }

  function retryAi() {
    if (snapshot && aiCtxRef.current) runAi(snapshot, runRef.current);
    else rescan(); // saved snapshot: rescan to rebuild the AI context, then ask
  }

  async function removeItem(item) {
    setHistory((h) => (h || []).filter((x) => x.id !== item.id));
    try { await deleteComparison(user, item); } catch { refreshHistory(); }
  }

  function copyLink() {
    navigator.clipboard?.writeText(window.location.href).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }).catch(() => {});
  }

  const board = useMemo(() => (snapshot ? scoreboard(snapshot.a, snapshot.b) : null), [snapshot]);
  const shownVerdict = verdict || (snapshot ? quickVerdict(snapshot.a, snapshot.b) : null);
  const loginHref = `/login?next=${encodeURIComponent(location.pathname)}`;
  const repoLink = (s) => (user ? `/repo/${s.owner}/${s.name}` : `/login?next=${encodeURIComponent(`/repo/${s.owner}/${s.name}`)}`);
  const busy = status === 'scanning';

  return (
    <div className={`page cmp-page${pair ? ' has-pair' : ''}`}>
      <header className="cmp-hero">
        <span className="mono ai-kicker">HEAD-TO-HEAD</span>
        <h1 className="page-title">Compare<span className="out">.</span></h1>
        {!pair && <p className="lead">Pick two repos. Get a verdict, a scoreboard, and answers to “which one should I use?”</p>}
      </header>

      <RepoPicker
        a={sel.a}
        b={sel.b}
        onChange={onPick}
        library={library}
        similar={similar}
        similarFor={sel.a?.split('/')[1]}
        disabled={busy}
      />

      {!pair && (
        <>
          <div className="examples cmp-presets">
            <span className="hand">popular matchups:</span>
            {PRESETS.map((p) => (
              <Link key={p.label} className="chip mono" to={compareUrl(p.a, p.b)}>{p.label}</Link>
            ))}
          </div>

          {history?.length > 0 && (
            <section className="cmp-section">
              <div className="cmp-section-head">
                <h2>Your comparisons</h2>
                {user && <Link className="chip" to="/library?tab=comparisons">All in Library →</Link>}
                {!user && <span className="mono muted">saved on this device · <Link to={loginHref}>sign in</Link> to keep them everywhere</span>}
              </div>
              <ComparisonList items={history} onRemove={removeItem} limit={6} />
            </section>
          )}
        </>
      )}

      {pair && status === 'scanning' && (
        <ScanProgress a={pair.a} b={pair.b} progress={progress} aiState="wait" />
      )}

      {pair && status === 'error' && (
        <div className="cmp-error">
          <p className="flag r">{error?.kind ? friendly(error) : error?.message}</p>
          <button className="btn" onClick={rescan}>Try again</button>
        </div>
      )}

      {pair && status === 'ready' && snapshot && board && (
        <div className="cmp-results">
          <div className="cmp-meta mono">
            <span className="muted">
              {source === 'saved' ? `Saved comparison · scanned ${ago(snapshot.at)}` : 'Saved to your comparisons'}
            </span>
            {stale && <span className="cmp-stale">new commits since this scan</span>}
            <span className="cmp-meta-acts">
              <button className="chip" onClick={copyLink}>{copied ? 'Link copied ✓' : 'Copy link'}</button>
              <button className="chip" onClick={rescan}>↻ Re-scan</button>
            </span>
          </div>

          <section className="mu">
            {[['a', snapshot.a, board.winsA], ['b', snapshot.b, board.winsB]].map(([side, s]) => (
              <article key={side} className={`mu-side ${side} grain`}>
                <div className="mu-id">
                  {s.avatar && <img src={s.avatar} alt="" />}
                  <div>
                    <span className="mono muted">{s.owner}/</span>
                    <h2>{s.name}</h2>
                  </div>
                </div>
                {s.description && <p className="mu-desc">{s.description}</p>}
                <div className="mu-tags mono">
                  {s.license && <span>{s.license}</span>}
                  {s.archived && <span className="warn">archived</span>}
                  {s.topics.slice(0, 4).map((t) => <span key={t}>#{t}</span>)}
                </div>
                <LanguageBar languages={s.languages} />
                <div className="mu-acts">
                  <Link className="btn sm" to={repoLink(s)}>Open in explorer</Link>
                  <a className="btn sm" href={s.htmlUrl} target="_blank" rel="noreferrer">GitHub ↗</a>
                </div>
              </article>
            ))}
            <div className="mu-mid" aria-label={`${snapshot.a.name} wins ${board.winsA} metrics, ${snapshot.b.name} wins ${board.winsB}`}>
              <span className={`mu-score a${board.winsA > board.winsB ? ' lead' : ''}`}>{board.winsA}</span>
              <span className="mu-vs mono">VS</span>
              <span className={`mu-score b${board.winsB > board.winsA ? ' lead' : ''}`}>{board.winsB}</span>
              <small className="mono muted">metric wins</small>
            </div>
          </section>

          <VerdictCard
            a={snapshot.a}
            b={snapshot.b}
            verdict={shownVerdict}
            status={aiStatus}
            error={aiError}
            onRetry={retryAi}
            loginHref={loginHref}
          >
            <CompareChat a={snapshot.a} b={snapshot.b} verdict={verdict} canAi={canAi} />
          </VerdictCard>

          <Scoreboard a={snapshot.a} b={snapshot.b} board={board} />

          <div className="cmp-hubs-grid">
            {[snapshot.a, snapshot.b].map((s, i) => (
              <section key={s.key} className={`cmp-hub-box ${i ? 'b' : 'a'}`}>
                <span className="mono ai-kicker">MOST-IMPORTED FILES · {s.name}</span>
                {s.hubs.length ? (
                  <ul>
                    {s.hubs.map((h) => (
                      <li key={h.path} className="mono">
                        <span>{h.path}</span>
                        <span className="muted">{h.fanIn} in · {h.fanOut} out</span>
                      </li>
                    ))}
                  </ul>
                ) : <p className="muted">No internal imports found.</p>}
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
