import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useRepo } from '../../hooks/useRepo';
import { useAuth } from '../../hooks/useAuth';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { getReadme, githubUrl, listBranches, rawUrl } from '../../services/github';
import { saveRepo } from '../../services/db';
import { getLocalAiStatus } from '../../services/ai';
import { getCachedRepoTour, loadRepoTour } from '../../lib/repoBrief';
import { friendly } from '../../services/errors';
import { allFilePaths, ancestors, flatten, searchPaths } from '../../lib/tree';
import { ago, bytes, num } from '../../lib/format';
import { renderMarkdown } from '../../lib/markdown';
import { formatLines, parseLines } from '../../lib/refs';
import { loadPreferences } from '../../lib/preferences';
import { compareUrl } from '../../lib/compareUrl';
import FileTree from './FileTree';
import FileViewer from './FileViewer';
import { RepoBrief, StackLayout, readmeOutline } from './QuickRead';
import GuidedTour from './GuidedTour';
import StarGraph from './StarGraph';
import LanguageBar from './LanguageBar';
import { FullPageSpinner, Spinner } from '../ui/Spinner';
import EmptyState from '../ui/EmptyState';

const GALLERY_IMG_RE = /\.(png|jpe?g|webp|gif|svg)$/i;
const SKIP_IMG_RE = /(favicon|apple-touch|manifest|node_modules|badge|shield)/i;
const KEY_FILE_NAMES = ['package.json', 'README.md', 'src/index.ts', 'src/index.js', 'src/vanilla.ts', 'src/react.ts', 'src/App.jsx', 'src/main.jsx', 'index.html'];

/**
 * The whole-repo explorer:
 * Top bar has centered [ Overview | Graph | Code ] pill tabs.
 * URL holds ?ref=branch, ?view=graph, and ?path=file so every view is linkable.
 */
export default function Explorer({ owner, name, demo = false }) {
  const [params, setParams] = useSearchParams();
  const ref = params.get('ref') || undefined;
  const path = params.get('path') || '';
  const viewParam = params.get('view') || '';
  const defaultView = loadPreferences().defaultView;
  const activeTab = viewParam === 'graph'
    ? 'graph'
    : viewParam === 'overview'
      ? 'overview'
      : viewParam === 'code' || path
        ? 'code'
        : defaultView === 'graph'
          ? 'graph'
          : defaultView === 'code'
            ? 'code'
            : 'overview';

  const data = useRepo(owner, name, ref);
  const { repo, branch, tree, languages, status, error, lazy, loadDir, reveal, loadingDirs } = data;
  const { user } = useAuth();
  useDocumentTitle(`${owner}/${name}`);

  const [expanded, setExpanded] = useState(() => new Set());
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [saved, setSaved] = useState(null);
  const [sideOpen, setSideOpen] = useState(false);
  const [sideCollapsed, setSideCollapsed] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [localAi, setLocalAi] = useState(false);

  useEffect(() => {
    getLocalAiStatus().then((s) => setLocalAi(s.configured)).catch(() => setLocalAi(false));
  }, []);

  // Guided tour state: keep cached tour data separate from open/closed visibility so closing never forces a rebuild
  const [savedTour, setSavedTour] = useState(null);
  const [tourOpen, setTourOpen] = useState(false);
  const [tourIndex, setTourIndex] = useState(0);
  const [tourLoading, setTourLoading] = useState(false);
  const [tourError, setTourError] = useState(null);
  const tour = tourOpen ? savedTour : null;

  // README fetched once so Overview & Tour share it
  const [readme, setReadme] = useState(undefined);
  useEffect(() => {
    if (!branch?.commitSha) return;
    setReadme(undefined);
    const ac = new AbortController();
    getReadme(owner, name, branch.commitSha, { signal: ac.signal }).then(setReadme).catch(() => setReadme(null));
    return () => ac.abort();
  }, [owner, name, branch?.commitSha]);

  // Reset per repo / branch / commit and hydrate any previously built tour from cache
  useEffect(() => {
    setExpanded(new Set());
    setQuery('');
    setSaved(null);
    setTourOpen(false);
    setTourIndex(0);
    setTourError(null);
    setAskOpen(false);
    const cached = branch?.commitSha ? getCachedRepoTour(owner, name, branch.commitSha) : null;
    setSavedTour(cached?.stops?.length ? cached : null);
  }, [owner, name, ref, branch?.commitSha]);

  // Deep link: open folders above selected path
  useEffect(() => {
    if (!tree || !path) return;
    if (lazy) reveal(path);
    setExpanded((s) => {
      const up = ancestors(path);
      const node = tree.nodes.get(path);
      if (node?.type === 'dir') up.push(path);
      if (up.every((a) => s.has(a))) return s;
      const n = new Set(s); up.forEach((a) => n.add(a)); return n;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, path]);

  // Auto-save to library
  useEffect(() => {
    if (demo || !user || !repo) return;
    saveRepo(user.id, repo).then(() => setSaved('saved')).catch(() => setSaved('error'));
  }, [demo, user, repo]);

  const setTab = useCallback((tab, targetPath) => {
    setParams((prev) => {
      const n = new URLSearchParams(prev);
      if (tab === 'graph') {
        n.set('view', 'graph');
      } else if (tab === 'overview') {
        if (defaultView !== 'overview') n.set('view', 'overview');
        else n.delete('view');
        n.delete('path');
      } else {
        if (targetPath) {
          n.delete('view');
          n.set('path', targetPath);
        } else {
          n.set('view', 'code');
        }
      }
      return n;
    });
    setSideOpen(false);
  }, [setParams, defaultView]);

  const go = useCallback((p, range) => {
    setParams((prev) => {
      const n = new URLSearchParams(prev);
      n.delete('view');
      if (p) n.set('path', p); else n.delete('path');
      if (p && range && range.start) n.set('lines', formatLines(range)); else n.delete('lines');
      return n;
    });
    setSideOpen(false);
  }, [setParams]);

  const openFileWithAsk = useCallback((p) => {
    go(p);
    setAskOpen(true);
  }, [go]);

  const toggle = useCallback((node) => {
    const opening = !expanded.has(node.path);
    setExpanded((s) => {
      const n = new Set(s);
      if (opening) n.add(node.path); else n.delete(node.path);
      return n;
    });
    if (opening) loadDir(node);
  }, [expanded, loadDir]);

  const repoPaths = useMemo(() => (tree ? allFilePaths(tree) : []), [tree]);

  const rows = useMemo(() => {
    if (!tree) return [];
    return deferredQuery.trim() ? searchPaths(tree, deferredQuery) : flatten(tree, expanded);
  }, [tree, expanded, deferredQuery]);

  // Launch Guided Tour directly ON TOP OF THE GRAPH VIEW (reuses cached tour unless repo/branch/commit changed)
  async function startTour() {
    if (!tree || !repo || !branch) return;
    if (savedTour?.stops?.length) {
      setTourIndex(0);
      setTourError(null);
      setTourOpen(true);
      setTab('graph');
      return;
    }
    const cachedTour = getCachedRepoTour(owner, name, branch.commitSha);
    if (cachedTour?.stops?.length) {
      setSavedTour(cachedTour);
      setTourIndex(0);
      setTourError(null);
      setTourOpen(true);
      setTab('graph');
      return;
    }
    setTourLoading(true);
    setTourError(null);
    setTab('graph');
    try {
      const result = await loadRepoTour({ owner, name, repo, branch, tree, languages, readme, demo, localAi });
      setSavedTour(result);
      setTourIndex(0);
      setTourOpen(true);
    } catch (e) {
      setTourError(e);
    } finally {
      setTourLoading(false);
    }
  }

  function jumpTour(nextIdx) {
    if (!tour?.stops?.length) return;
    const clamped = Math.max(0, Math.min(tour.stops.length - 1, nextIdx));
    setTourIndex(clamped);
    // If currently in Code view, also navigate to that stop's file
    if (activeTab === 'code') go(tour.stops[clamped].path);
  }

  // Pick a default file when clicking the "Code" tab with no file selected yet
  function openCodeTab() {
    if (path) { setTab('code', path); return; }
    const firstKey = KEY_FILE_NAMES.find((k) => tree?.nodes.get(k)?.type === 'file') || repoPaths[0];
    if (firstKey) setTab('code', firstKey);
    else setTab('overview');
  }

  if (status === 'loading' && !repo) return <FullPageSpinner label={`Scanning ${owner}/${name}…`} />;
  if (status === 'error') {
    return (
      <div className="page narrow">
        <EmptyState
          title="Couldn't open that repo"
          tone="err"
          note={error?.kind === 'not_found' ? 'double-check the spelling?' : undefined}
          action={<Link className="btn" to={user ? '/dashboard' : '/'}>Try another repo</Link>}
        >
          {friendly(error)}
        </EmptyState>
      </div>
    );
  }
  if (!tree) return <FullPageSpinner />;

  const selectedNode = path ? tree.nodes.get(path) : null;
  const canUseAI = Boolean(demo || user || localAi);

  return (
    <div className="explorer">
      {/* Top Bar: Left (repo + branch) · Center (Overview | Graph | Code) · Right (stats) */}
      <div className="ex-top">
        <div className="ex-id">
          <button
            className="btn sm ex-collapse-btn"
            onClick={() => setSideCollapsed((c) => !c)}
            aria-label={sideCollapsed ? 'Show sidebar' : 'Hide sidebar'}
            title={sideCollapsed ? 'Show file tree' : 'Hide file tree'}
          >
            {sideCollapsed ? '☰' : '◧'}
          </button>
          <p className="repochip mono">
            {demo && <span className="demo-pill">demo</span>}
            <a href={repo.html_url} target="_blank" rel="noreferrer">{repo.full_name}</a>
            {repo.private && <span className="muted">private</span>}
          </p>
          <BranchPicker owner={owner} name={name} current={branch.name} onPick={(b) => setParams(b === repo.default_branch ? {} : { ref: b })} />
        </div>

        {/* Centered 3-Tab Pill Switcher */}
        <nav className="ex-tabs" role="tablist" aria-label="Explorer views">
          <button
            role="tab"
            aria-selected={activeTab === 'overview'}
            className={activeTab === 'overview' ? 'act' : ''}
            onClick={() => setTab('overview')}
          >
            Overview
          </button>
          <button
            role="tab"
            aria-selected={activeTab === 'graph'}
            className={activeTab === 'graph' ? 'act' : ''}
            onClick={() => setTab('graph')}
          >
            Graph
          </button>
          <button
            role="tab"
            aria-selected={activeTab === 'code'}
            className={activeTab === 'code' ? 'act' : ''}
            onClick={openCodeTab}
          >
            Code
          </button>
        </nav>

        <div className="ex-right">
          <dl className="ex-stats mono">
            <div><dt>Files</dt><dd>{lazy ? `${num(tree.nodes.size)}+` : num(tree.fileCount)}</dd></div>
            <div><dt>Stars</dt><dd>{num(repo.stargazers_count)}</dd></div>
            <div><dt>Last commit</dt><dd>{ago(branch.date)}</dd></div>
          </dl>
          {saved === 'saved' && <span className="mono muted ex-saved">In library ✓</span>}
          <Link className="btn sm" to={compareUrl(repo.full_name)} title={`Compare ${repo.name} with another repo`}>⇄ Compare</Link>
          <button className="btn sm ex-files-btn" onClick={() => setSideOpen((o) => !o)} aria-expanded={sideOpen}>Files</button>
        </div>
      </div>

      {tourError && (
        <div className="tour-err mono">
          <span>{friendly(tourError)}</span>
          <button className="btn sm" onClick={() => setTourError(null)}>Dismiss</button>
        </div>
      )}

      {/* Compact Tour bar only when user steps into Code view during an active tour */}
      {tour && activeTab === 'code' && (
        <GuidedTour
          tour={tour}
          index={tourIndex}
          onJump={jumpTour}
          onClose={() => setTourOpen(false)}
          onBackToGraph={() => setTab('graph')}
          onAskFile={selectedNode?.type === 'file' ? () => setAskOpen(true) : undefined}
        />
      )}

      <div className={`ex-body ${sideCollapsed ? 'collapsed' : ''}`}>
        <aside className={`ex-side ${sideOpen ? 'open' : ''}`} aria-label="Repository files">
          <div className="ex-search">
            <input
              type="search"
              placeholder={`Search ${lazy ? 'loaded ' : ''}files…`}
              aria-label="Search files"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="mono"
            />
          </div>
          {lazy && <p className="mono ex-hint">Huge repo: folders load as you open them.</p>}
          {query && rows.length === 0 && <p className="mono ex-hint">No files match "{query}".</p>}
          <FileTree
            rows={rows}
            expanded={expanded}
            selected={activeTab === 'code' ? path : ''}
            loadingDirs={loadingDirs}
            onToggle={toggle}
            onSelect={(n) => go(n.path)}
          />
        </aside>

        <div className={`ex-main ${activeTab === 'graph' ? 'ex-main-graph' : ''}`}>
          {activeTab === 'graph' && (
            <StarGraph
              owner={owner}
              name={name}
              repo={repo}
              branch={branch}
              tree={tree}
              repoPaths={repoPaths}
              demo={demo}
              tour={tour}
              tourIndex={tourIndex}
              onTourJump={jumpTour}
              onTourClose={() => setTourOpen(false)}
              onOpenFile={go}
              onAskFile={openFileWithAsk}
              onStartTour={startTour}
              tourLoading={tourLoading}
              canUseAI={canUseAI}
            />
          )}

          {activeTab === 'code' && selectedNode?.type === 'file' && (
            <FileViewer
              owner={owner}
              name={name}
              repo={repo}
              branch={branch}
              node={selectedNode}
              onNavigate={go}
              repoPaths={repoPaths}
              tree={tree}
              highlight={parseLines(params.get('lines'))}
              demo={demo}
              askOpen={askOpen}
              setAskOpen={setAskOpen}
            />
          )}

          {activeTab === 'code' && selectedNode?.type === 'dir' && (
            <DirView tree={tree} node={selectedNode} name={name} onNavigate={go} loading={loadingDirs.has(selectedNode.path)} />
          )}

          {activeTab === 'code' && path && !selectedNode && !lazy && (
            <EmptyState title="That path isn't in this branch" action={<button className="btn" onClick={() => setTab('overview')}>Back to overview</button>} />
          )}

          {activeTab === 'overview' && (
            <Overview
              owner={owner}
              name={name}
              repo={repo}
              branch={branch}
              tree={tree}
              repoPaths={repoPaths}
              languages={languages}
              readme={readme}
              demo={demo}
              onNavigate={go}
              onOpenGraph={() => setTab('graph')}
              onStartTour={startTour}
              tourLoading={tourLoading}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function BranchPicker({ owner, name, current, onPick }) {
  const [branches, setBranches] = useState(null);
  const load = () => { if (!branches) listBranches(owner, name).then((b) => setBranches(b.map((x) => x.name))).catch(() => setBranches([current])); };
  const list = branches || [current];
  return (
    <label className="branch mono">
      <span className="sr-only">Branch</span>
      <span aria-hidden="true">⎇</span>
      <select value={current} onFocus={load} onPointerDown={load} onChange={(e) => onPick(e.target.value)}>
        {!list.includes(current) && <option>{current}</option>}
        {list.map((b) => <option key={b}>{b}</option>)}
      </select>
    </label>
  );
}

function DirView({ tree, node, name, onNavigate, loading }) {
  const kids = tree.children.get(node.path) || [];
  const crumbs = node.path.split('/');
  return (
    <section className="viewer" aria-label={`Folder ${node.path}`}>
      <div className="viewer-bar">
        <nav className="crumbs mono" aria-label="Path">
          <button onClick={() => onNavigate(null)}>{name}</button>
          {crumbs.map((c, i) => (
            <span key={i}><span className="sep">/</span>
              {i < crumbs.length - 1 ? <button onClick={() => onNavigate(crumbs.slice(0, i + 1).join('/'))}>{c}</button> : <b>{c}</b>}
            </span>
          ))}
        </nav>
        <span className="mono muted">{kids.length} items</span>
      </div>
      {loading ? <div className="viewer-pad"><Spinner label="Loading folder…" /></div> : (
        <ul className="dirlist">
          {kids.slice(0, 1000).map((k) => (
            <li key={k.path}>
              <button onClick={() => onNavigate(k.path)}>
                <span className="mono">{k.type === 'dir' ? '▸' : ' '}</span>
                <span>{k.name}{k.type === 'dir' ? '/' : ''}</span>
                <span className="mono muted">{k.type === 'file' ? bytes(k.size) : ''}</span>
              </button>
            </li>
          ))}
          {kids.length > 1000 && <li className="mono muted">…and {num(kids.length - 1000)} more. Use search.</li>}
        </ul>
      )}
    </section>
  );
}

/**
 * Welcoming, visual Overview page:
 * - Hero banner with owner avatar, stats, quick actions (Graph / Tour / GitHub), and language bar
 * - Visual gallery pulling real images/artwork directly from the repository
 * - Bento row: AI Summary Card + Key Files & Folders Snapshot
 * - Rendered README.md with Rendered / Raw toggle
 */
// "4 days ago" -> "4d ago", so the stat tile never truncates
const agoShort = (d) => ago(d).replace(/(\d+) (second|minute|hour|day|week|month|year)s? ago/, (_, n, u) => `${n}${u === 'month' ? 'mo' : u[0]} ago`);

function Overview({ owner, name, repo, branch, tree, repoPaths, languages, readme, demo, onNavigate, onOpenGraph, onStartTour, tourLoading }) {
  const [rawMode, setRawMode] = useState(false);
  const [wide, setWide] = useState(false); // README expanded to fill the page
  const readmeBody = useRef(null);
  const outline = useMemo(() => readmeOutline(readme), [readme]);

  useEffect(() => {
    if (!wide) return undefined;
    const esc = (e) => { if (e.key === 'Escape') setWide(false); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [wide]);

  // scroll the README (inside its own box) to the heading with this text
  const jumpTo = (title) => {
    const go = () => {
      const box = readmeBody.current;
      if (!box) return;
      const h = [...box.querySelectorAll('h1,h2,h3,h4')].find((el) => el.textContent.replace(/[*_`]/g, '').trim() === title);
      if (h) box.scrollTo({ top: h.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 8, behavior: 'smooth' });
    };
    if (rawMode) { setRawMode(false); setTimeout(go, 60); } else go();
  };

  // Handle in-README #anchor links (e.g., Table of Contents) smoothly inside the README container
  const onReadmeClick = (e) => {
    const a = e.target.closest?.('a[href^="#"]');
    if (!a) return;
    const id = decodeURIComponent(a.getAttribute('href').slice(1));
    const box = readmeBody.current;
    if (!id || !box) return;
    const target = [...box.querySelectorAll('[id]')].find((el) => el.id === id || el.id.toLowerCase() === id.toLowerCase());
    if (target) {
      e.preventDefault();
      box.scrollTo({ top: target.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 8, behavior: 'smooth' });
    }
  };

  const readmeHtml = useMemo(() => {
    if (!readme || rawMode) return '';
    const trimmed = readme.length > 80000 ? `${readme.slice(0, 80000)}\n\n…` : readme;
    return renderMarkdown(trimmed, { owner, name, ref: branch.commitSha });
  }, [readme, rawMode, owner, name, branch.commitSha]);

  // Pull real images/photos/logos from the repo for the visual media strip
  const repoImages = useMemo(() => {
    if (repo.private) return [];
    const imgs = repoPaths
      .filter((p) => GALLERY_IMG_RE.test(p) && !SKIP_IMG_RE.test(p))
      .sort((a, b) => {
        // Prefer raster screenshots/banners over SVGs, and shallow paths first
        const score = (p) => (p.endsWith('.svg') ? 2 : 0) + (p.includes('screenshot') || p.includes('banner') || p.includes('bear') || p.includes('logo') ? -1 : 0);
        return score(a) - score(b) || a.split('/').length - b.split('/').length;
      })
      .slice(0, 6);
    return imgs.map((p) => ({
      path: p,
      name: p.split('/').pop(),
      url: rawUrl(owner, name, branch.commitSha, p),
    }));
  }, [repoPaths, repo.private, owner, name, branch.commitSha]);

  // Auto-detected key entry files & top-level folders
  const keyFiles = useMemo(() => KEY_FILE_NAMES.filter((k) => tree.nodes.get(k)?.type === 'file').slice(0, 5), [tree]);
  const topFolders = useMemo(() => {
    const kids = tree.children.get('') || [];
    return kids.filter((k) => k.type === 'dir' && !k.name.startsWith('.')).slice(0, 6);
  }, [tree]);

  return (
    <div className={`overview fit ${wide ? 'readme-open' : ''}`}>
      <header className="ov-hero grain">
        <div className="ov-glow" aria-hidden="true" />
        <div className="ov-cta">
          <button type="button" className="btn main" onClick={onOpenGraph}>✦ Explore Star Graph →</button>
          <a className="btn" href={githubUrl(owner, name, branch.name)} target="_blank" rel="noreferrer">
              <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" /></svg> GitHub <span aria-hidden="true">↗</span>
            </a>
        </div>
        <div className="ov-hero-row">
          <div className="ov-ident">
            {repo.owner?.avatar_url && (
              <img className="ov-avatar" src={repo.owner.avatar_url} alt={owner} />
            )}
            <div className="ov-hero-id">
              <span className="mono muted ov-crumb">
                {owner} / {branch.name}
                {repo.license?.spdx_id && repo.license.spdx_id !== 'NOASSERTION' && <em>{repo.license.spdx_id}</em>}
              </span>
              <h1 className="ov-title" title={repo.name}>{repo.name}</h1>
              {repo.description && <p className="ov-tag">{repo.description}</p>}
            </div>
          </div>
        </div>
        <div className="ov-vitals">
          <div className="ov-stats">
            <div><b>{num(repo.stargazers_count)}</b><span className="mono">stars</span></div>
            <div><b>{num(repo.forks_count)}</b><span className="mono">forks</span></div>
            <div><b>{num(tree.fileCount)}</b><span className="mono">files</span></div>
            <div><b>{agoShort(branch.date)}</b><span className="mono">updated</span></div>
          </div>
          <LanguageBar languages={languages} />
        </div>
      </header>

      <div className="ov-col ov-left">
        <RepoBrief
          owner={owner}
          name={name}
          repo={repo}
          branch={branch}
          tree={tree}
          languages={languages}
          readme={readme}
          demo={demo}
          onNavigate={onNavigate}
          onStartTour={onStartTour}
          tourLoading={tourLoading}
        />
      </div>

      <div className="ov-col ov-mid">
        <StackLayout tree={tree} languages={languages} topFolders={topFolders} onNavigate={onNavigate} />

        {outline.length > 0 && (
          <section className="ov-card ov-toc-card" aria-label="README sections">
            <div className="ov-sec-head"><span className="mono ai-kicker">What the README covers</span><span className="mono muted">{outline.length} sections</span></div>
            <ol className="ov-toc">
              {outline.map((o, i) => (
                <li key={o.title} className={`lvl${o.level}`}>
                  <button onClick={() => jumpTo(o.title)} title={`Jump to “${o.title}”`}><i className="mono">{String(i + 1).padStart(2, '0')}</i><span>{o.title}</span></button>
                </li>
              ))}
            </ol>
          </section>
        )}

        {repoImages.length > 0 && (
          <section className="ov-card ov-shots-card" aria-label="Screenshots">
            <div className="ov-sec-head">
              <span className="mono ai-kicker">Screenshots</span>
              <span className="mono muted">{repoImages.length} in the repo</span>
            </div>
            <div className="ov-strip">
              {repoImages.slice(0, 3).map((img) => (
                <button key={img.path} className="ov-thumb" onClick={() => onNavigate(img.path)} title={img.path}>
                  <img src={img.url} alt={img.name} loading="lazy" />
                  <span className="mono">{img.name}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>

      <section className="readme ov-col" aria-label="README">
        <div className="viewer-bar">
          <span className="mono">README.md</span>
          <div className="viewer-acts">
            {readme && (
              <div className="seg" role="group" aria-label="README mode">
                <button className={!rawMode ? 'act' : ''} onClick={() => setRawMode(false)}>Rendered</button>
                <button className={rawMode ? 'act' : ''} onClick={() => setRawMode(true)}>Raw</button>
              </div>
            )}
            <button className="btn sm" onClick={() => setWide((w) => !w)} aria-pressed={wide} title={wide ? 'Back to overview (Esc)' : 'Expand README'}>
              {wide ? '⤡ Collapse' : '⤢ Expand'}
            </button>
          </div>
        </div>
        {readme === undefined && <div className="viewer-pad"><Spinner label="Loading README…" /></div>}
        {readme === null && <p className="viewer-pad muted">This repo has no README.</p>}
        {readme && !rawMode && (
          <article className="md-body" ref={readmeBody} onClick={onReadmeClick} dangerouslySetInnerHTML={{ __html: readmeHtml }} />
        )}
        {readme && rawMode && (
          <pre className="readme-text">{readme.length > 60000 ? `${readme.slice(0, 60000)}\n\n…` : readme}</pre>
        )}
      </section>
    </div>
  );
}
