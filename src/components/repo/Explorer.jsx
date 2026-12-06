import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useRepo } from '../../hooks/useRepo';
import { useAuth } from '../../hooks/useAuth';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { getReadme, githubUrl, listBranches } from '../../services/github';
import { saveRepo } from '../../services/db';
import { friendly } from '../../services/errors';
import { ancestors, flatten, searchPaths } from '../../lib/tree';
import { ago, bytes, num } from '../../lib/format';
import FileTree from './FileTree';
import FileViewer from './FileViewer';
import RepoSummary from './RepoSummary';
import LanguageBar from './LanguageBar';
import { FullPageSpinner, Spinner } from '../ui/Spinner';
import EmptyState from '../ui/EmptyState';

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

  // reset per repo
  useEffect(() => { setExpanded(new Set()); setQuery(''); setSaved(null); }, [owner, name, ref]);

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

  const rows = useMemo(() => {
    if (!tree) return [];
    return deferredQuery.trim() ? searchPaths(tree, deferredQuery) : flatten(tree, expanded);
  }, [tree, expanded, deferredQuery]);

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

  return (
    <div className="explorer">
      <div className="ex-top">
        <div className="ex-id">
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
          {saved === 'saved' && <span className="mono muted">In your library ✓</span>}
          <button className="btn sm ex-files-btn" onClick={() => setSideOpen((o) => !o)} aria-expanded={sideOpen}>Files</button>
        </div>
      </div>

      <div className="ex-body">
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
            selected={path}
            loadingDirs={loadingDirs}
            onToggle={toggle}
            onSelect={(n) => go(n.path)}
          />
        </aside>

        <div className="ex-main">
          {selectedNode?.type === 'file' && (
            <FileViewer owner={owner} name={name} repo={repo} branch={branch} node={selectedNode} onNavigate={go} />
          )}
          {selectedNode?.type === 'dir' && (
            <DirView tree={tree} node={selectedNode} name={name} onNavigate={go} loading={loadingDirs.has(selectedNode.path)} />
          )}
          {path && !selectedNode && !lazy && (
            <EmptyState title="That path isn't in this branch" action={<button className="btn" onClick={() => go(null)}>Back to overview</button>} />
          )}
          {!path && (
            <Overview owner={owner} name={name} repo={repo} branch={branch} tree={tree} languages={languages} demo={demo} />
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

function Overview({ owner, name, repo, branch, tree, languages, demo }) {
  const [readme, setReadme] = useState(undefined);
  useEffect(() => {
    const ac = new AbortController();
    getReadme(owner, name, branch.commitSha, { signal: ac.signal }).then(setReadme).catch(() => setReadme(null));
    return () => ac.abort();
  }, [owner, name, branch.commitSha]);

  return (
    <div className="overview">
      <header className="ov-head">
        <h1 className="ov-title">{repo.name}</h1>
        {repo.description && <p className="lead">{repo.description}</p>}
        <LanguageBar languages={languages} />
      </header>

      <RepoSummary owner={owner} name={name} repo={repo} branch={branch} tree={tree} languages={languages} readme={readme} demo={demo} />

      <section className="readme" aria-label="README">
        <div className="viewer-bar">
          <span className="mono">README</span>
          <a className="btn sm" href={githubUrl(owner, name, branch.name)} target="_blank" rel="noreferrer">GitHub ↗</a>
        </div>
        {readme === undefined && <div className="viewer-pad"><Spinner label="Loading README…" /></div>}
        {readme === null && <p className="viewer-pad muted">This repo has no README.</p>}
        {readme && <pre className="readme-text">{readme.length > 60000 ? `${readme.slice(0, 60000)}\n\n…` : readme}</pre>}
      </section>
    </div>
  );
}
