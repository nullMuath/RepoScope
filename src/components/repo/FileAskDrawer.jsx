import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { askAboutFile, demoAskAboutFile, getLocalAiStatus } from '../../services/ai';
import { friendly } from '../../services/errors';
import { parseRef } from '../../lib/refs';
import { findAnswer, findInRepo, isFindQuestion } from '../../lib/repoSearch';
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
 * Slide-over AI panel scoped to the currently open file.
 * Click a quick prompt or type any question about what the file does.
 */
export default function FileAskDrawer({ open, onClose, owner, name, commitSha, path, content, repoPaths, repo, branch, tree, quote, onClearQuote, demo, onNavigate }) {
  const { user } = useAuth();
  const [messages, setMessages] = useState([]);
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

  // Reset conversation when switching to a different file
  useEffect(() => {
    setMessages([]);
    setInput('');
    setErr(null);
    setBusy(false);
  }, [path, commitSha]);

  // Auto-scroll to newest message
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, busy]);

  if (!open) return null;

  async function send(questionText) {
    const q = questionText.trim();
    if (!q || busy || !canUse) return;
    setErr(null);
    const sel = quote;
    const nextHistory = [...messages, { role: 'user', text: sel ? `${q}  (lines ${sel.start}-${sel.end})` : q }];
    setMessages(nextHistory);
    setInput('');
    setBusy(true);
    try {
      // "where can I find…" questions search the whole repo (no AI call) and answer with jump links
      if (!sel && tree && repo && branch && isFindQuestion(q)) {
        const found = await findInRepo({ question: q, owner, name, repo, branch, tree });
        setMessages((m) => [...m, { role: 'assistant', text: findAnswer(q, found) }]);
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
            history: messages,
            selection: sel,
          });
      setMessages((m) => [...m, { role: 'assistant', text: res.answer }]);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }

  const fileName = path.split('/').pop();

  return (
    <aside className="ask-drawer" aria-label={`Ask AI about ${fileName}`}>
      <div className="ask-head">
        <div>
          <span className="mono ask-kicker">✦ Ask about file</span>
          <h4 className="ask-file mono" title={path}>{fileName}</h4>
        </div>
        <button className="btn sm" onClick={onClose} aria-label="Close AI panel">✕</button>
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
            <p className="muted">Ask anything about <code>{fileName}</code> — what its job is, how it connects to other files, or what a tricky block does.</p>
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

        {messages.map((m, i) => (
          <div key={i} className={`ask-msg ${m.role}`}>
            <span className="mono ask-who">{m.role === 'user' ? 'You' : 'RepoScope AI'}</span>
            {m.role === 'assistant'
              ? <RichAnswer text={m.text} onNavigate={onNavigate} />
              : <p>{m.text}</p>}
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
            placeholder={quote ? 'Ask about the selection…' : `Ask, or "where can I find…"`}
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
