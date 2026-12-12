import { useEffect, useMemo, useRef, useState } from 'react';
import { getFileText, githubUrl, MAX_PREVIEW_BYTES, rawUrl } from '../../services/github';
import { friendly } from '../../services/errors';
import { bytes, num } from '../../lib/format';
import { highlightCode, isImagePath, isMarkdownPath, isSvgPath } from '../../lib/highlight';
import { loadPreferences } from '../../lib/preferences';
import { renderMarkdown } from '../../lib/markdown';
import { Spinner } from '../ui/Spinner';
import EmptyState from '../ui/EmptyState';
import FileAskDrawer from './FileAskDrawer';
import { formatLines } from '../../lib/refs';

const LINE_H = 21;
const PAD_TOP = 12;

/**
 * File viewer with syntax highlighting, Markdown/Image/SVG preview, copy feedback,
 * line wrap toggle, line selection, and an integrated "Ask AI" side drawer.
 */
export default function FileViewer({
  owner, name, repo, branch, node, onNavigate, repoPaths, tree, highlight = null, demo = false, askOpen, setAskOpen,
}) {
  const [state, setState] = useState({ status: 'loading' });
  const [copied, setCopied] = useState(false);
  const [wrap, setWrap] = useState(() => loadPreferences().codeWrap);
  const [viewMode, setViewMode] = useState('preview'); // 'preview' | 'code' for .md and .svg
  const [activeLine, setActiveLine] = useState(null);
  const [hl, setHl] = useState(highlight);
  const [pick, setPick] = useState(null); // { start, end, text, x, y } for the floating "ask" button
  const [quote, setQuote] = useState(null);
  const codeRef = useRef(null);
  const srcRef = useRef(null);
  const hlKey = highlight ? `${highlight.start}-${highlight.end}` : '';

  const isImg = isImagePath(node.path) && !repo.private;
  const isMd = isMarkdownPath(node.path);
  const isSvg = isSvgPath(node.path);

  useEffect(() => { setHl(highlight); }, [node.path, hlKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setQuote(null); setPick(null); }, [node.path]);

  useEffect(() => {
    setActiveLine(null);
    setCopied(false);
    setViewMode(isMd || isSvg ? 'preview' : 'code');
  }, [node.path, isMd, isSvg]);

  useEffect(() => {
    if (isImg) {
      setState({ status: 'ready', imageUrl: rawUrl(owner, name, branch.commitSha, node.path) });
      return;
    }
    const ac = new AbortController();
    setState({ status: 'loading' });
    getFileText(owner, name, branch.commitSha, node.path, { size: node.size, isPrivate: repo.private, signal: ac.signal })
      .then((res) => setState({ status: 'ready', ...res }))
      .catch((error) => { if (error.name !== 'AbortError') setState({ status: 'error', error }); });
    return () => ac.abort();
  }, [owner, name, branch.commitSha, node.path, node.size, repo.private, isImg]);

  const lines = useMemo(() => (state.text != null ? state.text.split('\n') : null), [state.text]);
  const highlightedHtml = useMemo(
    () => (state.text != null ? highlightCode(state.text, node.path) : ''),
    [state.text, node.path],
  );
  const markdownHtml = useMemo(() => {
    if (!isMd || state.text == null || viewMode !== 'preview') return '';
    const baseDir = node.path.includes('/') ? node.path.slice(0, node.path.lastIndexOf('/')) : '';
    return renderMarkdown(state.text, { owner, name, ref: branch.commitSha, baseDir });
  }, [isMd, state.text, viewMode, owner, name, branch.commitSha, node.path]);

  // scroll the highlighted lines into the middle of the view once the code is there
  useEffect(() => {
    if (!hl || !lines || !codeRef.current) return;
    const el = codeRef.current;
    const mid = PAD_TOP + ((hl.start + hl.end) / 2 - 1) * LINE_H;
    el.scrollTo({ top: Math.max(0, mid - el.clientHeight / 2), behavior: 'smooth' });
  }, [hl, lines, viewMode]);

  function readSelection() {
    const sel = window.getSelection();
    const code = srcRef.current;
    if (!sel || sel.isCollapsed || !sel.rangeCount || !code) { setPick(null); return; }
    const r = sel.getRangeAt(0);
    if (!code.contains(r.startContainer) || !code.contains(r.endContainer)) { setPick(null); return; }
    const text = sel.toString().replace(/\n+$/, '');
    if (!text.trim()) { setPick(null); return; }
    const before = document.createRange();
    before.selectNodeContents(code);
    before.setEnd(r.startContainer, r.startOffset);
    const start = before.toString().split('\n').length;
    const end = start + text.split('\n').length - 1;
    const rect = r.getBoundingClientRect();
    setPick({ start, end, text, x: Math.min(rect.right, window.innerWidth - 150), y: rect.bottom + 8 });
  }

  function askAboutSelection() {
    if (!pick) return;
    setQuote({ start: pick.start, end: pick.end, text: pick.text });
    setHl({ start: pick.start, end: pick.end });
    setPick(null);
    window.getSelection()?.removeAllRanges();
    setAskOpen(true);
  }

  const crumbs = node.path.split('/');
  const href = githubUrl(owner, name, branch.name, node.path);

  function copyCode() {
    if (state.text == null) return;
    navigator.clipboard?.writeText(state.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => {});
  }

  return (
    <div className={`viewer-split ${askOpen ? 'with-ask' : ''}`}>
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
            {lines && <span className="mono muted viewer-meta">{num(lines.length)} lines · {bytes(node.size)}</span>}
            {(isMd || isSvg) && state.text != null && (
              <div className="seg" role="group" aria-label="View mode">
                <button className={viewMode === 'preview' ? 'act' : ''} onClick={() => setViewMode('preview')}>Preview</button>
                <button className={viewMode === 'code' ? 'act' : ''} onClick={() => setViewMode('code')}>Code</button>
              </div>
            )}
            {lines && hl && viewMode === 'code' && (
              <button className="hl-clear mono" onClick={() => { setHl(null); setQuote(null); }} title="Clear highlight">
                lines {formatLines(hl)} ✕
              </button>
            )}
            {lines && viewMode === 'code' && (
              <button className="btn sm" aria-pressed={wrap} onClick={() => setWrap((w) => !w)} title="Toggle line wrap">
                Wrap
              </button>
            )}
            {state.text != null && (
              <button className="btn sm" onClick={copyCode}>
                {copied ? 'Copied ✓' : 'Copy'}
              </button>
            )}
            {state.text != null && (
              <button
                className={`btn sm ${askOpen ? 'main' : 'ai-btn'}`}
                onClick={() => setAskOpen((o) => !o)}
                aria-expanded={askOpen}
              >
                ✦ Ask AI
              </button>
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
            Binary files aren't shown as text.
          </EmptyState>
        )}

        {state.imageUrl && (
          <div className="media-preview">
            <div className="media-frame">
              <img src={state.imageUrl} alt={node.name} />
            </div>
            <p className="mono muted">{node.path} · {bytes(node.size)}</p>
          </div>
        )}

        {isSvg && state.text != null && viewMode === 'preview' && !repo.private && (
          <div className="media-preview">
            <div className="media-frame">
              <img src={rawUrl(owner, name, branch.commitSha, node.path)} alt={node.name} />
            </div>
            <p className="mono muted">{node.path} · {bytes(node.size)}</p>
          </div>
        )}

        {isMd && state.text != null && viewMode === 'preview' && (
          <article
            className="md-body viewer-md"
            onClick={(e) => {
              const a = e.target.closest?.('a[href^="#"]');
              if (!a) return;
              let id = a.getAttribute('href').slice(1);
              try { id = decodeURIComponent(id); } catch { /* keep it as written */ }
              const target = [...e.currentTarget.querySelectorAll('[id]')].find((el) => el.id === id || el.id.toLowerCase() === id.toLowerCase());
              if (target) {
                e.preventDefault();
                target.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }
            }}
            dangerouslySetInnerHTML={{ __html: markdownHtml }}
          />
        )}

        {lines && (viewMode === 'code' || (!isMd && !(isSvg && !repo.private))) && (
          <div
            ref={codeRef}
            className={`code ${wrap && !hl ? 'wrap' : ''}`}
            tabIndex={0}
            aria-label="File contents"
            onMouseUp={() => setTimeout(readSelection, 0)}
            onKeyUp={(e) => { if (e.key.startsWith('Arrow') || e.key === 'Shift') readSelection(); }}
            onScroll={() => pick && setPick(null)}
          >
            {hl && (
              <div
                className="hl-range"
                style={{ top: PAD_TOP + (hl.start - 1) * LINE_H, height: (hl.end - hl.start + 1) * LINE_H }}
                aria-hidden="true"
              />
            )}
            <div className="gutter" aria-hidden="true">
              {lines.map((_, i) => {
                const n = i + 1;
                return (
                  <button
                    key={n}
                    type="button"
                    className={`gnum ${activeLine === n ? 'act' : ''}`}
                    onClick={() => setActiveLine((cur) => (cur === n ? null : n))}
                  >
                    {n}
                  </button>
                );
              })}
            </div>
            <pre className="src" ref={srcRef}>
              <code className="hljs" dangerouslySetInnerHTML={{ __html: highlightedHtml }} />
            </pre>
          </div>
        )}
      </section>

      {pick && (
        <button
          type="button"
          className="ask-pick"
          style={{ left: pick.x, top: pick.y }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={askAboutSelection}
        >
          ✦ Ask about this
        </button>
      )}

      {state.text != null && (
        <FileAskDrawer
          open={askOpen}
          onClose={() => setAskOpen(false)}
          owner={owner}
          name={name}
          commitSha={branch.commitSha}
          path={node.path}
          content={state.text}
          repoPaths={repoPaths}
          repo={repo}
          branch={branch}
          tree={tree}
          quote={quote}
          onClearQuote={() => { setQuote(null); setHl(null); }}
          demo={demo}
          onNavigate={onNavigate}
        />
      )}
    </div>
  );
}
