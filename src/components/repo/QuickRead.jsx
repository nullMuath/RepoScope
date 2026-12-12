import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { useLiveAi } from '../../hooks/useLiveAi';
import { getCachedRepoBrief, loadRepoBrief } from '../../lib/repoBrief';
import { friendly } from '../../services/errors';

// What a top-level folder usually means, so a stranger can read the layout at a glance.
const FOLDER_HINTS = {
  src: 'the source code', lib: 'library code', app: 'the application', apps: 'the runnable apps', packages: 'separate packages (monorepo)',
  docs: 'documentation', doc: 'documentation', examples: 'example projects', example: 'example project', demo: 'a demo app',
  tests: 'automated tests', test: 'automated tests', __tests__: 'automated tests', scripts: 'helper scripts', public: 'static assets',
  assets: 'images and static files', cmd: 'command-line entry points', pkg: 'reusable Go packages', internal: 'private implementation',
  '.github': 'CI and community files', components: 'UI components', pages: 'pages / routes', api: 'API code', server: 'backend code', client: 'frontend code',
  benchmarks: 'performance benchmarks', bin: 'executables', config: 'configuration', migrations: 'database migrations',
};

// Root files that reveal the stack.
const STACK_FILES = [
  ['package.json', 'Node / npm'], ['tsconfig.json', 'TypeScript'], ['Cargo.toml', 'Rust'], ['go.mod', 'Go'], ['pyproject.toml', 'Python'], ['requirements.txt', 'Python'],
  ['setup.py', 'Python'], ['pom.xml', 'Java'], ['build.gradle', 'Gradle'], ['Gemfile', 'Ruby'], ['composer.json', 'PHP'], ['Dockerfile', 'Docker'],
  ['pnpm-workspace.yaml', 'pnpm workspace'], ['vite.config.ts', 'Vite'], ['vite.config.js', 'Vite'], ['next.config.js', 'Next.js'], ['next.config.mjs', 'Next.js'],
  ['rollup.config.mjs', 'Rollup'], ['rollup.config.js', 'Rollup'], ['webpack.config.js', 'Webpack'], ['vitest.config.ts', 'Vitest'], ['jest.config.js', 'Jest'],
  ['eslint.config.mjs', 'ESLint'], ['eslint.config.js', 'ESLint'], ['.eslintrc.json', 'ESLint'],
];

/** First real paragraph of a README: skips badges, headings, images, tables and code. */
function readmeLead(readme) {
  if (!readme) return '';
  for (const para of readme.replace(/\r/g, '').split(/\n\s*\n/)) {
    const t = para.trim();
    if (!t || /^(#|!\[|\[!\[|<|\||```|>|-{3,}|={3,}|\*{3,})/.test(t)) continue;
    const clean = t.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    if (clean.length >= 40) return clean.length > 260 ? `${clean.slice(0, 257).replace(/\s+\S*$/, '')}…` : clean;
  }
  return '';
}

/** Headings of a README, in order, for the "Sections" card. */
export function readmeOutline(readme) {
  if (!readme) return [];
  const out = [], seen = new Set();
  let fence = false;
  for (const line of readme.replace(/\r/g, '').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const m = /^(#{1,3})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) continue;
    const title = m[2].replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/<[^>]+>/g, '').replace(/[*_`]/g, '').trim();
    if (!title || seen.has(title)) continue;
    seen.add(title); out.push({ level: m[1].length, title });
  }
  return out.slice(0, 14);
}

/**
 * "What is this repo?": asks the summarize API as soon as the page opens (demo = local preview,
 * the server caches per commit), and shows an instant README/description read while it loads
 * or if the call fails or the visitor is signed out.
 */
export function RepoBrief({ owner, name, repo, branch, tree, languages, readme, demo, onNavigate, onStartTour, tourLoading }) {
  const { user } = useAuth();
  const live = useLiveAi();
  const canAI = Boolean(demo || user);
  const [state, setState] = useState(() => {
    if (!canAI) return { status: 'off' };
    const cached = getCachedRepoBrief(owner, name, branch?.commitSha, live);
    return cached ? { status: 'ready', ...cached } : { status: 'loading' };
  });
  const fallback = useMemo(() => readmeLead(readme) || repo.description || 'No description yet. Open the README or the Graph to see what it does.', [repo.description, readme]);

  useEffect(() => {
    if (!canAI) {
      setState({ status: 'off' });
      return undefined;
    }
    // Serve cached AI summary immediately without waiting for README or making any requests
    const cached = getCachedRepoBrief(owner, name, branch?.commitSha, live);
    if (cached) {
      setState({ status: 'ready', ...cached });
      return undefined;
    }
    if (readme === undefined) return undefined; // wait for the README so the model sees it
    let current = true;
    setState({ status: 'loading' });
    loadRepoBrief({ owner, name, repo, branch, tree, languages, readme, live })
      .then((res) => { if (current) setState({ status: 'ready', ...res }); })
      .catch((error) => { if (current) setState({ status: 'error', error }); });
    return () => { current = false; };
    // re-run only when the repo / commit changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canAI, live, owner, name, branch.commitSha, readme === undefined]);

  const p = state.status === 'ready' ? state.parsed : null;
  const structured = p && !p.paragraphs;

  return (
    <section className="brief" aria-label="What is this repo">
      <div className="brief-head">
        <span className="mono ai-kicker"><b aria-hidden="true">✦</b> What is this repo?</span>
        {state.status === 'ready' && <span className="mono muted brief-src">{state.demoPreview ? 'demo answer · not AI' : `AI · ${state.cached ? 'cached' : 'fresh'} · ${branch.commitSha.slice(0, 7)}`}</span>}
        {state.status === 'loading' && <span className="mono muted brief-src"><span className="dots">✦ {live ? 'AI is reading the repo' : 'Reading the repo'}</span></span>}
      </div>

      <p className="brief-lead">{structured && p.summary ? p.summary : fallback}</p>
      {p?.paragraphs && p.paragraphs.map((t, i) => <p key={i} className="brief-p">{t}</p>)}

      {structured && p.architecture && (
        <div className="brief-sec"><span className="mono muted">How it's built</span><p>{p.architecture}</p></div>
      )}

      {structured && p.startHere?.length > 0 && (
        <div className="brief-sec">
          <span className="mono muted">Start reading here</span>
          <ol className="brief-picks">
            {p.startHere.map((item, i) => (
              <li key={item.path}>
                <button onClick={() => onNavigate?.(item.path)}>
                  <i className="mono">{i + 1}</i>
                  <span><b className="mono">{item.path}</b><em>{item.reason}</em></span>
                  <span aria-hidden="true" className="go">→</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      )}

      {state.status === 'loading' && <div className="brief-skel" aria-hidden="true"><i /><i /><i /></div>}
      {state.status === 'error' && <p className="flag r brief-err">{friendly(state.error)} Showing the quick read instead.</p>}
      {state.status === 'off' && (
        <Link className="btn sm brief-signin" to={`/login?next=${encodeURIComponent(`/repo/${owner}/${name}`)}`}>✦ Sign in for the AI summary</Link>
      )}
      {onStartTour && canAI && (
        <button className="btn sm brief-tour" onClick={onStartTour} disabled={tourLoading}>{tourLoading ? 'Building tour…' : '▸ Take a guided tour'}</button>
      )}
    </section>
  );
}

/** Built with (chips) + how it's laid out (folders), from files we already have. No AI. */
export function StackLayout({ tree, languages, topFolders, onNavigate }) {
  const stack = useMemo(() => {
    const seen = new Set();
    STACK_FILES.forEach(([file, label]) => { if (tree.nodes.get(file)?.type === 'file') seen.add(label); });
    if (tree.nodes.get('.github')) seen.add('GitHub Actions');
    return [...seen].slice(0, 7);
  }, [tree]);
  const langs = useMemo(() => Object.keys(languages || {}).slice(0, 3), [languages]);
  if (!langs.length && !stack.length && !topFolders.length) return null;
  return (
    <section className="ov-card" aria-label="Stack and layout">
      {(langs.length > 0 || stack.length > 0) && (
        <div className="qr-block">
          <span className="mono ai-kicker">Built with</span>
          <div className="qr-chips">
            {langs.map((l) => <span key={l} className="ov-pill mono">{l}</span>)}
            {stack.filter((s) => !langs.includes(s)).map((s) => <span key={s} className="ov-pill mono alt">{s}</span>)}
          </div>
        </div>
      )}
      {topFolders.length > 0 && (
        <div className="qr-block">
          <span className="mono ai-kicker">How it's laid out</span>
          <ul className="qr-folders">
            {topFolders.slice(0, 5).map((d) => (
              <li key={d.path}><button className="mono" onClick={() => onNavigate(d.path)}>{d.name}/</button><span>{FOLDER_HINTS[d.name.toLowerCase()] || 'project files'}</span></li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
