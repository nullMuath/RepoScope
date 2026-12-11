import { useEffect, useRef, useState } from 'react';
import { askComparison } from '../../services/ai';
import { friendly } from '../../services/errors';
import { derive, loadPairChat, savePairChat } from '../../lib/compare';

/** Plain-text digest of both sides + verdict, sent as context with each question. */
function buildBrief(a, b, verdict) {
  const side = (label, s) => {
    const d = derive(s);
    return [
      `${label}: ${s.fullName} — ${s.description || 'no description'}`,
      `  topics: ${s.topics.join(', ') || 'none'}; languages: ${Object.keys(s.languages || {}).slice(0, 5).join(', ')}; license: ${s.license || 'none'}`,
      `  stars ${d.stars}, forks ${d.forks}, open issues ${d.openIssues}, last push ${Math.round(d.lastPushDays ?? 0)} days ago, age ${(d.ageYears ?? 0).toFixed(1)} years`,
      `  ${d.sourceFiles} source files, ${d.lines} lines, ${d.importsPerFile.toFixed(2)} imports/file, ${Math.round(d.deadPct)}% never imported`,
      `  most-imported files: ${(s.hubs || []).map((h) => h.path).join(', ') || 'none'}`,
    ].join('\n');
  };
  const v = verdict && !verdict.quick
    ? `\nEarlier verdict: ${verdict.verdict}\nDifferences: ${(verdict.differences || []).join(' | ')}`
    : '';
  return `${side('A', a)}\n${side('B', b)}${v}`;
}

/** Render **bold** without injecting HTML. */
function Rich({ text }) {
  return text.split(/\n{2,}/).map((para, i) => (
    <p key={i}>
      {para.split(/(\*\*[^*]+\*\*)/g).map((part, j) => (
        part.startsWith('**') && part.endsWith('**') ? <b key={j}>{part.slice(2, -2)}</b> : <span key={j}>{part}</span>
      ))}
    </p>
  ));
}

export default function CompareChat({ a, b, verdict, canAi }) {
  const [messages, setMessages] = useState(() => loadPairChat(a.fullName, b.fullName));
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const endRef = useRef(null);

  useEffect(() => { setMessages(loadPairChat(a.fullName, b.fullName)); }, [a.fullName, b.fullName]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: 'nearest' }); }, [messages.length, busy]);

  const suggestions = [
    `Which is easier to learn?`,
    `How hard is moving from ${a.name} to ${b.name}?`,
    `Which one scales better for a big app?`,
  ];

  async function ask(question) {
    const text = question.trim();
    if (!text || busy) return;
    const next = [...messages, { role: 'user', text }];
    setMessages(next);
    setQ('');
    setBusy(true);
    setErr(null);
    try {
      const res = await askComparison({
        a, b,
        brief: buildBrief(a, b, verdict),
        question: text,
        history: messages.map((m) => ({ role: m.role, text: m.text })),
      });
      const done = [...next, { role: 'assistant', text: res.answer || 'No answer.' }];
      setMessages(done);
      savePairChat(a.fullName, b.fullName, done);
    } catch (e) {
      setErr(friendly(e));
      setMessages(messages);
      setQ(text);
    } finally {
      setBusy(false);
    }
  }

  function clear() {
    setMessages([]);
    savePairChat(a.fullName, b.fullName, []);
  }

  if (!canAi) return null;

  return (
    <div className="cchat">
      <div className="cchat-head">
        <span className="mono ai-kicker">ASK ABOUT THIS MATCHUP</span>
        {messages.length > 0 && <button className="chip" onClick={clear}>Clear</button>}
      </div>
      {messages.length > 0 && (
        <div className="cchat-log">
          {messages.map((m, i) => (
            <div key={i} className={`cchat-msg ${m.role}`}>
              {m.role === 'user' ? <p>{m.text}</p> : <Rich text={m.text} />}
            </div>
          ))}
          {busy && <div className="cchat-msg assistant"><p className="muted"><i className="pulse" /> thinking…</p></div>}
          <div ref={endRef} />
        </div>
      )}
      {messages.length === 0 && (
        <div className="cchat-sugs">
          {suggestions.map((s) => <button key={s} className="chip" onClick={() => ask(s)} disabled={busy}>{s}</button>)}
        </div>
      )}
      {err && <p className="flag r">{err}</p>}
      <form className="cchat-form" onSubmit={(e) => { e.preventDefault(); ask(q); }}>
        <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Ask anything about ${a.name} vs ${b.name}…`} disabled={busy} maxLength={600} />
        <button className="btn" type="submit" disabled={busy || !q.trim()}>Ask</button>
      </form>
    </div>
  );
}
