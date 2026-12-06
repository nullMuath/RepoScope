import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { askAboutFile, demoAskAboutFile } from '../../services/ai';
import { friendly } from '../../services/errors';
import { Spinner } from '../ui/Spinner';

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
        const p = tok.slice(2, -2).trim();
        return (
          <button key={i} className="inline-file mono" onClick={() => onNavigate?.(p)} title={`Open ${p}`}>
            {p}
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
export default function FileAskDrawer({ open, onClose, owner, name, commitSha, path, content, repoPaths, demo, onNavigate }) {
  const { user } = useAuth();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const listRef = useRef(null);
  const canUse = Boolean(demo || user);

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
    const nextHistory = [...messages, { role: 'user', text: q }];
    setMessages(nextHistory);
    setInput('');
    setBusy(true);
    try {
      const res = demo
        ? await demoAskAboutFile({ path, content, question: q, repoPaths })
        : await askAboutFile({
            owner,
            name,
            commitSha,
            path,
            content,
            question: q,
            repoPaths,
            history: messages,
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
          <span className="mono ask-kicker">✦ Ask AI {demo ? '· Demo' : ''}</span>
          <h4 className="ask-file mono" title={path}>{fileName}</h4>
        </div>
        <button className="btn sm" onClick={onClose} aria-label="Close AI panel">✕</button>
      </div>

      <div className="ask-body" ref={listRef}>
        {messages.length === 0 && (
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

      {canUse && (
        <form className="ask-form" onSubmit={(e) => { e.preventDefault(); send(input); }}>
          <input
            type="text"
            className="field mono"
            placeholder={`Ask about ${fileName}…`}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={busy}
            maxLength={500}
          />
          <button className="btn main sm" type="submit" disabled={busy || !input.trim()}>
            Send
          </button>
        </form>
      )}
    </aside>
  );
}
