import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useRepo } from '../../hooks/useRepo';
import { useAuth } from '../../hooks/useAuth';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { getFileText, getReadme, githubUrl, listBranches, rawUrl } from '../../services/github';
import { saveRepo } from '../../services/db';
import { buildSummaryContext, demoGenerateTour, generateTour } from '../../services/ai';
import { friendly } from '../../services/errors';
import { allFilePaths, ancestors, flatten, searchPaths } from '../../lib/tree';
import { ago, bytes, num } from '../../lib/format';
import { renderMarkdown } from '../../lib/markdown';
import FileTree from './FileTree';
import FileViewer from './FileViewer';
import RepoSummary from './RepoSummary';
import GuidedTour from './GuidedTour';
import StarGraph from './StarGraph';
import LanguageBar from './LanguageBar';
import { FullPageSpinner, Spinner } from '../ui/Spinner';
import EmptyState from '../ui/EmptyState';

const MANIFESTS = ['package.json', 'requirements.txt', 'pyproject.toml', 'Cargo.toml', 'go.mod'];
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
  const activeTab = viewParam === 'graph' ? 'graph' : path ? 'code' : 'overview';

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

  // Guided tour state
  const [tour, setTour] = useState(null);
  const [tourIndex, setTourIndex] = useState(0);
  const [tourLoading, setTourLoading] = useState(false);
  const [tourError, setTourError] = useState(null);

  // README fetched once so Overview & Tour share it
  const [readme, setReadme] = useState(undefined);
  useEffect(() => {
    if (!branch?.commitSha) return;
    setReadme(undefined);
    const ac = new AbortController();
    getReadme(owner, name, branch.commitSha, { signal: ac.signal }).then(setReadme).catch(() => setReadme(null));
    return () => ac.abort();
  }, [owner, name, branch?.commitSha]);

  // Reset per repo / branch
  useEffect(() => {
    setExpanded(new Set());
    setQuery('');
    setSaved(null);
    setTour(null);
    setTourIndex(0);
    setTourError(null);
    setAskOpen(false);
  }, [owner, name, ref]);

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
        n.delete('view');
        n.delete('path');
      } else {
        n.delete('view');
        if (targetPath) n.set('path', targetPath);
      }
      return n;
    });
    setSideOpen(false);
  }, [setParams]);

  const go = useCallback((p) => {
    setParams((prev) => {
      const n = new URLSearchParams(prev);
      n.delete('view');
      if (p) n.set('path', p); else n.delete('path');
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

  // Launch Guided Tour directly ON TOP OF THE GRAPH VIEW
  async function startTour() {
    if (!tree || !repo || !branch) return;
    if (tour?.stops?.length) {
      setTourIndex(0);
      setTab('graph');
      return;
    }
    setTourLoading(true);
    setTourError(null);
    setTab('graph');
    try {
      let result;
      if (demo) {
        result = await demoGenerateTour({ repo, paths: repoPaths });
      } else {
        const present = MANIFESTS.filter((m) => tree.nodes.get(m)?.type === 'file');
        const manifests = {};
        await Promise.all(present.map(async (m) => {
          const res = await getFileText(owner, name, branch.commitSha, m, { size: tree.nodes.get(m).size, isPrivate: repo.private }).catch(() => null);
          if (res?.text) manifests[m] = res.text.slice(0, 3000);
        }));
        const context = buildSummaryContext({ repo, languages, readme, paths: repoPaths, manifests });
        result = await generateTour({ owner, name, commitSha: branch.commitSha, context });
      }
      setTour(result);
      setTourIndex(0);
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
  const canUseAI = Boolean(demo || user);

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
          onClose={() => setTour(null)}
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
              onTourClose={() => setTour(null)}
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
function Overview({ owner, name, repo, branch, tree, repoPaths, languages, readme, demo, onNavigate, onOpenGraph, onStartTour, tourLoading }) {
  const [rawMode, setRawMode] = useState(false);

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
    <div className="overview">
      {/* Welcoming Hero Banner */}
      <header className="ov-hero grain">
        <div className="ov-hero-top">
          {repo.owner?.avatar_url && (
            <img className="ov-avatar" src={repo.owner.avatar_url} alt={owner} />
          )}
          <div className="ov-hero-id">
            <span className="mono muted">{owner} / {branch.name}</span>
            <h1 className="ov-title">{repo.name}</h1>
          </div>
          {repo.license?.spdx_id && repo.license.spdx_id !== 'NOASSERTION' && (
            <span className="stamp">{repo.license.spdx_id}</span>
          )}
        </div>

        {repo.description && <p className="lead ov-desc">{repo.description}</p>}

        <div className="ov-meta-row mono">
          <span className="ov-pill">★ {num(repo.stargazers_count)} stars</span>
          <span className="ov-pill">⑂ {num(repo.forks_count)} forks</span>
          <span className="ov-pill">◈ {num(tree.fileCount)} files</span>
          <span className="ov-pill">⏱ Updated {ago(branch.date)}</span>
        </div>

        <div className="ov-hero-acts">
          <button className="btn main" onClick={onOpenGraph}>✦ Explore Star Graph</button>
          <button className="btn ai-btn" onClick={onStartTour} disabled={tourLoading}>
            {tourLoading ? 'Building tour…' : '▸ Guided Tour'}
          </button>
          <a className="btn" href={githubUrl(owner, name, branch.name)} target="_blank" rel="noreferrer">GitHub ↗</a>
        </div>

        <LanguageBar languages={languages} />
      </header>

      {/* Visual Media Gallery pulled directly from the repo */}
      {repoImages.length > 0 && (
        <section className="ov-gallery" aria-label="Visuals from this repository">
          <div className="ov-sec-head">
            <span className="mono ai-kicker">Visuals from the repo</span>
            <span className="mono muted">{repoImages.length} {repoImages.length === 1 ? 'asset' : 'assets'} · click to inspect</span>
          </div>
          <div className="ov-gallery-grid">
            {repoImages.map((img) => (
              <button key={img.path} className="ov-shot" onClick={() => onNavigate(img.path)} title={img.path}>
                <div className="ov-shot-frame">
                  <img src={img.url} alt={img.name} loading="lazy" />
                </div>
                <span className="mono ov-shot-cap">{img.path}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Bento Grid: AI Summary + Quick Architecture Snapshot */}
      <div className="ov-bento">
        <RepoSummary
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

        <aside className="ov-snap" aria-label="Repository quick map">
          <span className="mono ai-kicker">Quick map</span>
          <h3>Jump straight in</h3>
          {keyFiles.length > 0 && (
            <div className="ov-snap-group">
              <span className="mono muted">Key entry files</span>
              <div className="ov-snap-chips">
                {keyFiles.map((f) => (
                  <button key={f} className="file-chip mono" onClick={() => onNavigate(f)}>
                    {f} →
                  </button>
                ))}
              </div>
            </div>
          )}
          {topFolders.length > 0 && (
            <div className="ov-snap-group">
              <span className="mono muted">Top folders</span>
              <div className="ov-snap-chips">
                {topFolders.map((d) => (
                  <button key={d.path} className="chip mono" onClick={() => onNavigate(d.path)}>
                    ▸ {d.name}/
                  </button>
                ))}
              </div>
            </div>
          )}
          <p className="hand ov-snap-note">or hit Graph to see every import</p>
        </aside>
      </div>

      {/* Rendered README */}
      <section className="readme" aria-label="README">
        <div className="viewer-bar">
          <span className="mono">README.md</span>
          <div className="viewer-acts">
            {readme && (
              <div className="seg" role="group" aria-label="README mode">
                <button className={!rawMode ? 'act' : ''} onClick={() => setRawMode(false)}>Rendered</button>
                <button className={rawMode ? 'act' : ''} onClick={() => setRawMode(true)}>Raw</button>
              </div>
            )}
            <a className="btn sm" href={githubUrl(owner, name, branch.name)} target="_blank" rel="noreferrer">GitHub ↗</a>
          </div>
        </div>
        {readme === undefined && <div className="viewer-pad"><Spinner label="Loading README…" /></div>}
        {readme === null && <p className="viewer-pad muted">This repo has no README.</p>}
        {readme && !rawMode && (
          <article className="md-body" dangerouslySetInnerHTML={{ __html: readmeHtml }} />
        )}
        {readme && rawMode && (
          <pre className="readme-text">{readme.length > 60000 ? `${readme.slice(0, 60000)}\n\n…` : readme}</pre>
        )}
      </section>
    </div>
  );
}
