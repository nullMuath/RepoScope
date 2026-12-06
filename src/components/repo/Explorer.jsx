import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useRepo } from '../../hooks/useRepo';
import { useAuth } from '../../hooks/useAuth';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { getFileText, getReadme, githubUrl, listBranches } from '../../services/github';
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
import LanguageBar from './LanguageBar';
import { FullPageSpinner, Spinner } from '../ui/Spinner';
import EmptyState from '../ui/EmptyState';

const MANIFESTS = ['package.json', 'requirements.txt', 'pyproject.toml', 'Cargo.toml', 'go.mod'];

/**
 * The whole-repo page: file tree on the left, file / folder / overview on the right.
 * URL holds the state (?ref=branch&path=file) so every view can be linked and the back button works.
 */
export default function Explorer({ owner, name, demo = false }) {
  const [params, setParams] = useSearchParams();
  const ref = params.get('ref') || undefined;
  const path = params.get('path') || '';
  const data = useRepo(owner, name, ref);
  const { repo, branch, tree, languages, status, error, lazy, loadDir, reveal, loadingDirs } = data;
  const { user } = useAuth();
  useDocumentTitle(`${owner}/${name}`);

  const [expanded, setExpanded] = useState(() => new Set());
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [saved, setSaved] = useState(null); // null | 'saved' | 'error'
  const [sideOpen, setSideOpen] = useState(false); // mobile drawer
  const [sideCollapsed, setSideCollapsed] = useState(false); // desktop collapse
  const [askOpen, setAskOpen] = useState(false);

  // Guided tour state
  const [tour, setTour] = useState(null);
  const [tourIndex, setTourIndex] = useState(0);
  const [tourLoading, setTourLoading] = useState(false);
  const [tourError, setTourError] = useState(null);

  // README fetched once at explorer level so both Overview and Tour can use it
  const [readme, setReadme] = useState(undefined);
  useEffect(() => {
    if (!branch?.commitSha) return;
    setReadme(undefined);
    const ac = new AbortController();
    getReadme(owner, name, branch.commitSha, { signal: ac.signal }).then(setReadme).catch(() => setReadme(null));
    return () => ac.abort();
  }, [owner, name, branch?.commitSha]);

  // reset per repo / branch
  useEffect(() => {
    setExpanded(new Set());
    setQuery('');
    setSaved(null);
    setTour(null);
    setTourIndex(0);
    setTourError(null);
    setAskOpen(false);
  }, [owner, name, ref]);

  // deep link: open the folders above the selected path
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

  // auto-save to the user's library (not for the public demo)
  useEffect(() => {
    if (demo || !user || !repo) return;
    saveRepo(user.id, repo).then(() => setSaved('saved')).catch(() => setSaved('error'));
  }, [demo, user, repo]);

  const go = useCallback((p) => {
    setParams((prev) => {
      const n = new URLSearchParams(prev);
      if (p) n.set('path', p); else n.delete('path');
      return n;
    });
    setSideOpen(false);
  }, [setParams]);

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

  async function startTour() {
    if (!tree || !repo || !branch) return;
    if (tour?.stops?.length) {
      setTourIndex(0);
      go(tour.stops[0].path);
      return;
    }
    setTourLoading(true);
    setTourError(null);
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
      if (result.stops?.[0]?.path) go(result.stops[0].path);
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
    go(tour.stops[clamped].path);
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

        <dl className="ex-stats mono">
          <div><dt>Files</dt><dd>{lazy ? `${num(tree.nodes.size)}+` : num(tree.fileCount)}</dd></div>
          <div><dt>Stars</dt><dd>{num(repo.stargazers_count)}</dd></div>
          <div><dt>Last commit</dt><dd>{ago(branch.date)}</dd></div>
        </dl>

        <div className="ex-acts">
          {canUseAI && (
            <button
              className={`btn sm ${tour ? 'main' : 'ai-btn'}`}
              onClick={startTour}
              disabled={tourLoading}
            >
              {tourLoading ? 'Building tour…' : tour ? '▸ Guided tour' : '▸ Tour'}
            </button>
          )}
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

      {tour && (
        <GuidedTour
          tour={tour}
          index={tourIndex}
          onJump={jumpTour}
          onClose={() => setTour(null)}
          onAskFile={selectedNode?.type === 'file' ? () => setAskOpen(true) : undefined}
        />
      )}

      <div className={`ex-body ${sideCollapsed ? 'collapsed' : ''}`}>
        <aside className={`ex-side ${sideOpen ? 'open' : ''}`} aria-label="Repository files">
          <div className="ex-side-head">
            <button
              className={`ov-nav-btn mono ${!path ? 'sel' : ''}`}
              onClick={() => go(null)}
            >
              <span>◈ Overview & AI</span>
            </button>
          </div>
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
            selected={path}
            loadingDirs={loadingDirs}
            onToggle={toggle}
            onSelect={(n) => go(n.path)}
          />
        </aside>

        <div className="ex-main">
          {selectedNode?.type === 'file' && (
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
          {selectedNode?.type === 'dir' && (
            <DirView tree={tree} node={selectedNode} name={name} onNavigate={go} loading={loadingDirs.has(selectedNode.path)} />
          )}
          {path && !selectedNode && !lazy && (
            <EmptyState title="That path isn't in this branch" action={<button className="btn" onClick={() => go(null)}>Back to overview</button>} />
          )}
          {!path && (
            <Overview
              owner={owner}
              name={name}
              repo={repo}
              branch={branch}
              tree={tree}
              languages={languages}
              readme={readme}
              demo={demo}
              onNavigate={go}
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

function Overview({ owner, name, repo, branch, tree, languages, readme, demo, onNavigate, onStartTour, tourLoading }) {
  const [rawMode, setRawMode] = useState(false);
  const readmeHtml = useMemo(() => {
    if (!readme || rawMode) return '';
    const trimmed = readme.length > 80000 ? `${readme.slice(0, 80000)}\n\n…` : readme;
    return renderMarkdown(trimmed, { owner, name, ref: branch.commitSha });
  }, [readme, rawMode, owner, name, branch.commitSha]);

  return (
    <div className="overview">
      <header className="ov-head">
        <h1 className="ov-title">{repo.name}</h1>
        {repo.description && <p className="lead">{repo.description}</p>}
        <LanguageBar languages={languages} />
      </header>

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
