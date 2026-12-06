import { useEffect, useMemo, useState } from 'react';
import { getFileText, githubUrl, MAX_PREVIEW_BYTES } from '../../services/github';
import { friendly } from '../../services/errors';
import { bytes, num } from '../../lib/format';
import { Spinner } from '../ui/Spinner';
import EmptyState from '../ui/EmptyState';

/** Shows one file at a commit, with line numbers. Big and binary files get a GitHub link instead. */
export default function FileViewer({ owner, name, repo, branch, node, onNavigate }) {
  const [state, setState] = useState({ status: 'loading' });

  useEffect(() => {
    const ac = new AbortController();
    setState({ status: 'loading' });
    getFileText(owner, name, branch.commitSha, node.path, { size: node.size, isPrivate: repo.private, signal: ac.signal })
      .then((res) => setState({ status: 'ready', ...res }))
      .catch((error) => { if (error.name !== 'AbortError') setState({ status: 'error', error }); });
    return () => ac.abort();
  }, [owner, name, branch.commitSha, node.path, node.size, repo.private]);

  const lines = useMemo(() => (state.text != null ? state.text.split('\n') : null), [state.text]);
  // one text node per column: cheap even for 30k-line files
  const gutter = useMemo(() => (lines ? lines.map((_, i) => i + 1).join('\n') : ''), [lines]);
  const crumbs = node.path.split('/');
  const href = githubUrl(owner, name, branch.name, node.path);

  return (
    <section className="viewer" aria-label={`File ${node.path}`}>
      <div className="viewer-bar">
        <nav className="crumbs mono" aria-label="Path">
          <button onClick={() => onNavigate(null)}>{name}</button>
          {crumbs.map((c, i) => (
            <span key={i}>
              <span className="sep">/</span>
              {i < crumbs.length - 1
                ? <button onClick={() => onNavigate(crumbs.slice(0, i + 1).join('/'))}>{c}</button>
                : <b>{c}</b>}
            </span>
          ))}
        </nav>
        <div className="viewer-acts">
          {lines && <span className="mono muted">{num(lines.length)} lines · {bytes(node.size)}</span>}
          {state.text != null && (
            <button className="btn sm" onClick={() => navigator.clipboard?.writeText(state.text)}>Copy</button>
          )}
          <a className="btn sm" href={href} target="_blank" rel="noreferrer">GitHub ↗</a>
        </div>
      </div>

      {state.status === 'loading' && <div className="viewer-pad"><Spinner label="Opening file…" /></div>}
      {state.status === 'error' && (
        <EmptyState title="Couldn't open this file" tone="err" action={<a className="btn" href={href} target="_blank" rel="noreferrer">Open on GitHub</a>}>
          {friendly(state.error)}
        </EmptyState>
      )}
      {state.tooLarge && (
        <EmptyState title="Too big to preview" note="we only preview files under 1 MB" action={<a className="btn" href={href} target="_blank" rel="noreferrer">Open on GitHub</a>}>
          {node.path} is {bytes(node.size)}. Previews stop at {bytes(MAX_PREVIEW_BYTES)}.
        </EmptyState>
      )}
      {state.binary && (
        <EmptyState title="Binary file" action={<a className="btn" href={href} target="_blank" rel="noreferrer">Open on GitHub</a>}>
          Images, fonts and other binary files aren't shown as text.
        </EmptyState>
      )}
      {lines && (
        <div className="code" tabIndex={0} aria-label="File contents">
          <pre className="gutter" aria-hidden="true">{gutter}</pre>
          <pre className="src">{state.text}</pre>
        </div>
      )}
    </section>
  );
}
