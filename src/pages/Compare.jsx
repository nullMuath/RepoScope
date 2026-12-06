import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { parseRepoInput } from '../lib/validators';
import { getBranch, getLanguages, getRepo, getTree } from '../services/github';
import { treeFromRecursive } from '../lib/tree';
import { analyzeRepoGraph } from '../lib/analyzer';
import { friendly } from '../services/errors';
import { num } from '../lib/format';
import LanguageBar from '../components/repo/LanguageBar';
import { Spinner } from '../components/ui/Spinner';

const PRESETS = [
  { label: 'Zustand vs Jotai', a: 'pmndrs/zustand', b: 'pmndrs/jotai' },
  { label: 'Ky vs Axios', a: 'sindresorhus/ky', b: 'axios/axios' },
  { label: 'Preact vs Solid', a: 'preactjs/preact', b: 'solidjs/solid' },
];

async function scanOne(spec) {
  const parsed = parseRepoInput(spec);
  if (!parsed) throw new Error(`Invalid repo "${spec}". Use owner/repo or a GitHub URL.`);
  const { owner, name } = parsed;
  const repo = await getRepo(owner, name);
  const [branch, languages] = await Promise.all([
    getBranch(owner, name, repo.default_branch),
    getLanguages(owner, name).catch(() => ({})),
  ]);
  const rawTree = await getTree(owner, name, branch.treeSha, true);
  const tree = treeFromRecursive(rawTree.tree || []);
  const graph = await analyzeRepoGraph({ owner, name, repo, branch, tree });
  const hubs = [...graph.nodes].sort((x, y) => y.fanIn - x.fanIn).slice(0, 5);
  const avgDeps = graph.nodes.length ? +(graph.edges.length / graph.nodes.length).toFixed(2) : 0;
  return { owner, name, repo, branch, languages, tree, graph, hubs, avgDeps };
}

function CompareBar({ label, aVal, bVal, aName, bName, lowerWins = false }) {
  const max = Math.max(1, aVal, bVal);
  const aPct = Math.round((aVal / max) * 100);
  const bPct = Math.round((bVal / max) * 100);
  const aWin = lowerWins ? aVal < bVal : aVal > bVal;
  const bWin = lowerWins ? bVal < aVal : bVal > aVal;
  return (
    <div className="cmp-metric">
      <div className="cmp-metric-head mono">
        <span className={aWin ? 'cmp-win-a' : ''}>{num(aVal)}</span>
        <span className="muted">{label}</span>
        <span className={bWin ? 'cmp-win-b' : ''}>{num(bVal)}</span>
      </div>
      <div className="cmp-bars" aria-label={`${label}: ${aName} ${aVal} vs ${bName} ${bVal}`}>
        <div className="cmp-bar-a"><i style={{ width: `${aPct}%` }} /></div>
        <div className="cmp-bar-b"><i style={{ width: `${bPct}%` }} /></div>
      </div>
    </div>
  );
}

export default function Compare() {
  const { user } = useAuth();
  const [inputA, setInputA] = useState('pmndrs/zustand');
  const [inputB, setInputB] = useState('pmndrs/jotai');
  const [status, setStatus] = useState('idle'); // idle | loading | ready | error
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  useDocumentTitle('Compare');

  async function runCompare(aStr = inputA, bStr = inputB) {
    setInputA(aStr);
    setInputB(bStr);
    setStatus('loading');
    setError(null);
    try {
      const [a, b] = await Promise.all([scanOne(aStr), scanOne(bStr)]);
      setResult({ a, b });
      setStatus('ready');
    } catch (e) {
      setError(e);
      setStatus('error');
    }
  }

  const graphLink = (side) =>
    user ? `/repo/${side.owner}/${side.name}?view=graph` : `/login?next=${encodeURIComponent(`/repo/${side.owner}/${side.name}?view=graph`)}`;

  return (
    <div className="page">
      <header className="cmp-hero">
        <span className="mono ai-kicker">HEAD-TO-HEAD</span>
        <h1 className="page-title">Compare<span className="out">.</span></h1>
        <p className="lead">Pit two GitHub repositories side-by-side: architecture size, import density, dead code, and core hub files.</p>
      </header>

      <form className="cmp-form" onSubmit={(e) => { e.preventDefault(); runCompare(); }}>
        <input
          className="field mono"
          value={inputA}
          onChange={(e) => setInputA(e.target.value)}
          placeholder="owner/repo A"
          aria-label="First repository"
        />
        <span className="cmp-vs mono">VS</span>
        <input
          className="field mono"
          value={inputB}
          onChange={(e) => setInputB(e.target.value)}
          placeholder="owner/repo B"
          aria-label="Second repository"
        />
        <button className="btn main" type="submit" disabled={status === 'loading'}>
          {status === 'loading' ? 'Comparing…' : 'Compare →'}
        </button>
      </form>

      <div className="examples" style={{ marginTop: 14 }}>
        <span className="hand">try a matchup:</span>
        {PRESETS.map((p) => (
          <button key={p.label} className="chip mono" onClick={() => runCompare(p.a, p.b)} disabled={status === 'loading'}>
            {p.label}
          </button>
        ))}
      </div>

      {status === 'loading' && (
        <div className="cmp-loading">
          <Spinner label={`Analyzing ${inputA} & ${inputB} in parallel…`} />
        </div>
      )}

      {status === 'error' && (
        <p className="flag r" style={{ marginTop: 24 }}>{error?.kind ? friendly(error) : error?.message}</p>
      )}

      {status === 'ready' && result && (
        <div className="cmp-results">
          {/* Side-by-side Hero Cards */}
          <div className="cmp-cards">
            {[
              { side: result.a, cls: 'a' },
              { side: result.b, cls: 'b' },
            ].map(({ side, cls }) => (
              <article key={side.repo.full_name} className={`cmp-card cmp-card-${cls} grain`}>
                <div className="cmp-card-head">
                  {side.repo.owner?.avatar_url && <img src={side.repo.owner.avatar_url} alt={side.owner} />}
                  <div>
                    <span className="mono muted">{side.owner}</span>
                    <h2>{side.name}</h2>
                  </div>
                </div>
                {side.repo.description && <p className="muted">{side.repo.description}</p>}
                <LanguageBar languages={side.languages} />
                <div className="cmp-card-acts">
                  <Link className="btn sm main" to={graphLink(side)}>✦ Open Star Graph</Link>
                  <a className="btn sm" href={side.repo.html_url} target="_blank" rel="noreferrer">GitHub ↗</a>
                </div>
              </article>
            ))}
          </div>

          {/* Visual Metric Bars */}
          <section className="cmp-board">
            <div className="cmp-board-head mono">
              <span className="cmp-win-a">● {result.a.name}</span>
              <span className="muted">METRICS SHOWDOWN</span>
              <span className="cmp-win-b">{result.b.name} ●</span>
            </div>
            <CompareBar label="GitHub Stars" aVal={result.a.repo.stargazers_count} bVal={result.b.repo.stargazers_count} aName={result.a.name} bName={result.b.name} />
            <CompareBar label="Total Repo Files" aVal={result.a.tree.fileCount} bVal={result.b.tree.fileCount} aName={result.a.name} bName={result.b.name} />
            <CompareBar label="Analyzed Source Files" aVal={result.a.graph.nodes.length} bVal={result.b.graph.nodes.length} aName={result.a.name} bName={result.b.name} />
            <CompareBar label="Internal Import Links" aVal={result.a.graph.edges.length} bVal={result.b.graph.edges.length} aName={result.a.name} bName={result.b.name} />
            <CompareBar label="Graveyard (Unimported)" aVal={result.a.graph.deadCount} bVal={result.b.graph.deadCount} aName={result.a.name} bName={result.b.name} lowerWins />
          </section>

          {/* Top 5 Core Hub Files Side-by-Side */}
          <div className="cmp-hubs-grid">
            {[result.a, result.b].map((side) => (
              <section key={side.repo.full_name} className="cmp-hub-box">
                <span className="mono ai-kicker">CORE HUBS · {side.name}</span>
                <ul>
                  {side.hubs.map((h) => (
                    <li key={h.id} className="mono">
                      <span>{h.path}</span>
                      <span className="muted">{h.fanIn} in · {h.fanOut} out</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
