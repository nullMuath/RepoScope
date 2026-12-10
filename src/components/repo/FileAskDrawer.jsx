import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { askAboutFile, demoAskAboutFile, getLocalAiStatus } from '../../services/ai';
import { friendly } from '../../services/errors';
import { parseRef } from '../../lib/refs';
import { findAnswer, findInRepo, isFindQuestion } from '../../lib/repoSearch';
import { appendRepoChat, clearRepoChat, useRepoChat } from '../../lib/repoChat';
import { Spinner } from '../ui/Spinner';

const QUOTE_PROMPTS = ['Explain this', 'Why is it written this way?', 'Any bugs here?'];

const QUICK_PROMPTS = [
  "What is this file's job?",
  'Walk me through how it works',
  'What does it depend on?',
  'Spot any bugs or edge cases',
];

/**
 * Render an AI answer with inline `code`, **bold**, and clickable [[path/to/file]] chips.
 */
function RichAnswer({ text, onNavigate }) {
  const paragraphs = String(text || '').split(/\n{2,}/);
  const renderInline = (str) => {
    // Split on [[file/path]], **bold**, *italic*, or `code`
    const tokens = str.split(/(\[\[[^\]]+\]\]|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
    return tokens.map((tok, i) => {
      if (tok.startsWith('[[') && tok.endsWith(']]')) {
        const raw = tok.slice(2, -2).trim();
        const { path: p, range } = parseRef(raw);
        return (
          <button key={i} className="inline-file mono" onClick={() => onNavigate?.(p, range)} title={range ? `Open ${p} at the matching lines` : `Open ${p}`}>
            {raw}
          </button>
        );
      }
      if (tok.startsWith('**') && tok.endsWith('**')) {
        return <strong key={i}>{tok.slice(2, -2)}</strong>;
      }
      if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
        return <em key={i} className="muted">{tok.slice(1, -1)}</em>;
      }
      if (tok.startsWith('`') && tok.endsWith('`')) {
        return <code key={i}>{tok.slice(1, -1)}</code>;
      }
      return <span key={i}>{tok}</span>;
    });
  };

  return (
    <div className="ask-rich">
      {paragraphs.map((para, idx) => (
        <p key={idx}>
          {para.split('\n').map((line, j) => (
            <span key={j}>
              {j > 0 && <br />}
              {renderInline(line)}
            </span>
          ))}
        </p>
      ))}
    </div>
  );
}

/**
 * Slide-over AI panel connected to the unified repository chat.
 * Shares history with Graph view's Ask & Traces chat so all repo, file, and line-selection Q&A live together.
 */
export default function FileAskDrawer({ open, onClose, owner, name, commitSha, path, content, repoPaths, repo, branch, tree, quote, onClearQuote, demo, onNavigate }) {
  const { user } = useAuth();
  const messages = useRepoChat(owner, name, commitSha);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [localAi, setLocalAi] = useState(false);
  const listRef = useRef(null);

  useEffect(() => {
    getLocalAiStatus().then((s) => setLocalAi(s.configured)).catch(() => setLocalAi(false));
  }, []);

  const useLiveAi = Boolean(localAi || (user && !demo));
  const canUse = Boolean(demo || user || localAi);

  useEffect(() => {
    setErr(null);
  }, [path, commitSha]);

  // Auto-scroll to newest message
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, busy, open]);

  if (!open) return null;

  async function send(questionText) {
    const q = questionText.trim();
    if (!q || busy || !canUse) return;
    setErr(null);
    const sel = quote ? { start: quote.start, end: quote.end, text: quote.text } : null;
    const priorHistory = messages.slice(-8).map((m) => ({ role: m.role, text: m.text }));

    appendRepoChat(owner, name, commitSha, {
      role: 'user',
      text: q,
      scope: 'file',
      path,
      selection: sel ? { start: sel.start, end: sel.end } : null,
    });
    setInput('');
    setBusy(true);
    try {
      // "where can I find…" questions search the whole repo (no AI call) and answer with jump links
      if (!sel && tree && repo && branch && isFindQuestion(q)) {
        const found = await findInRepo({ question: q, owner, name, repo, branch, tree });
        appendRepoChat(owner, name, commitSha, {
          role: 'assistant',
          text: findAnswer(q, found),
          scope: 'repo',
        });
        return;
      }
      const res = !useLiveAi
        ? await demoAskAboutFile({ path, content, question: q, repoPaths, selection: sel })
        : await askAboutFile({
            owner,
            name,
            commitSha,
            path,
            content,
            question: q,
            repoPaths,
            history: priorHistory,
            selection: sel,
          });
      appendRepoChat(owner, name, commitSha, {
        role: 'assistant',
        text: res.answer,
        scope: 'file',
        path,
        selection: sel ? { start: sel.start, end: sel.end } : null,
      });
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }

  const fileName = path.split('/').pop();

  return (
    <aside className="ask-drawer" aria-label={`Repo chat — ${fileName}`}>
      <div className="ask-head">
        <div>
          <span className="mono ask-kicker">✦ Repo Chat</span>
          <h4 className="ask-file mono" title={path}>{fileName}</h4>
        </div>
        <div className="ask-head-acts">
          {messages.length > 0 && (
            <button
              type="button"
              className="sg-clear-link mono"
              onClick={() => clearRepoChat(owner, name, commitSha)}
              title="Clear repo chat history"
            >
              clear
            </button>
          )}
          <button className="btn sm" onClick={onClose} aria-label="Close AI panel">✕</button>
        </div>
      </div>

      <div className="ask-body" ref={listRef}>
        {messages.length === 0 && quote && canUse && (
          <div className="ask-empty">
            <p className="muted">Ask about the lines you selected.</p>
            <div className="ask-chips">
              {QUOTE_PROMPTS.map((q) => (
                <button key={q} className="chip ask-chip" onClick={() => send(q)} disabled={busy}>{q}</button>
              ))}
            </div>
          </div>
        )}
        {messages.length === 0 && !quote && (
          <div className="ask-empty">
            <p className="muted">Ask anything about <code>{fileName}</code> or the repo — all questions and traces stay together here.</p>
            {canUse ? (
              <div className="ask-chips">
                {QUICK_PROMPTS.map((q) => (
                  <button key={q} className="chip ask-chip" onClick={() => send(q)} disabled={busy}>
                    {q}
                  </button>
                ))}
              </div>
            ) : (
              <Link className="btn main" to={`/login?next=${encodeURIComponent(`/repo/${owner}/${name}?path=${path}`)}`}>
                Sign in to ask AI
              </Link>
            )}
          </div>
        )}

        {messages.map((m) => (
          <div key={m.id} className={`ask-msg ${m.role}`}>
            <div className="ask-msg-meta mono">
              <span className="ask-who">{m.role === 'user' ? 'You' : 'RepoScope'}</span>
              {m.path && (
                <button
                  type="button"
                  className="ask-ctx-chip"
                  onClick={() => onNavigate?.(m.path, m.selection || undefined)}
                  title={`Open ${m.path}`}
                >
                  {m.path.split('/').pop()}
                  {m.selection ? `:${m.selection.start}${m.selection.end && m.selection.end !== m.selection.start ? `-${m.selection.end}` : ''}` : ''}
                </button>
              )}
              {m.scope === 'repo' && m.stops?.length > 0 && (
                <span className="ask-ctx-chip is-trace">✦ {m.stops.length}-stop trace</span>
              )}
            </div>

            {m.role === 'assistant'
              ? <RichAnswer text={m.text} onNavigate={onNavigate} />
              : <p>{m.text}</p>}

            {m.role === 'assistant' && m.stops?.length > 0 && (
              <ol className="sg-trace-stops mono">
                {m.stops.map((st, idx) => (
                  <li key={`${st.path}-${idx}`}>
                    <button type="button" onClick={() => onNavigate?.(st.path)} title={st.explanation || st.path}>
                      <span className="sg-stop-num">{idx + 1}</span>
                      <span className="sg-stop-name">{st.path.split('/').pop()}</span>
                      {st.role && <span className="sg-stop-role">{st.role}</span>}
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ))}

        {busy && (
          <div className="ask-msg assistant">
            <Spinner label={`Reading ${fileName}…`} />
          </div>
        )}

        {err && <p className="flag r">{friendly(err)}</p>}
      </div>

      {quote && (
        <div className="ask-quote mono">
          <span>lines {quote.start === quote.end ? quote.start : `${quote.start}-${quote.end}`}</span>
          <code>{quote.text.split('\n')[0].trim().slice(0, 60)}</code>
          <button type="button" onClick={onClearQuote} aria-label="Remove selection">✕</button>
        </div>
      )}

      {canUse && (
        <form className="ask-form" onSubmit={(e) => { e.preventDefault(); send(input); }}>
          <input
            type="text"
            className="field mono"
            placeholder={quote ? 'Ask about the selection…' : `Ask about ${fileName}, or "where can I find…"`}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={busy}
            maxLength={400}
          />
          <button className="btn main sm" type="submit" disabled={busy || !input.trim()}>
            Send
          </button>
        </form>
      )}
    </aside>
  );
}
