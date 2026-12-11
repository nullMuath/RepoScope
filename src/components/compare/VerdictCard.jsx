import { Link } from 'react-router-dom';

/** The headline: one-sentence verdict, pick-if lists, per-dimension winners, differences, migration note. */
export default function VerdictCard({ a, b, verdict, status, error, onRetry, loginHref, children }) {
  const quick = !verdict || verdict.quick;
  const winnerName = (w) => (w === 'a' ? a.name : w === 'b' ? b.name : 'Tie');

  return (
    <section className={`verdict grain${status === 'loading' ? ' loading' : ''}`}>
      <div className="verdict-top">
        <span className="mono ai-kicker">{quick ? 'QUICK READ · from the numbers' : 'AI VERDICT'}</span>
        {status === 'loading' && <span className="mono muted verdict-status"><i className="pulse" /> asking the AI…</span>}
        {status === 'error' && (
          <span className="mono verdict-status err">
            {error} <button className="chip" onClick={onRetry}>Retry</button>
          </span>
        )}
        {status === 'idle' && quick && (
          <button className="chip" onClick={onRetry}>✦ Get the AI verdict</button>
        )}
        {status === 'locked' && (
          <Link className="chip" to={loginHref}>Sign in for the AI verdict →</Link>
        )}
      </div>

      {verdict?.verdict
        ? <p className="verdict-line">{verdict.verdict}</p>
        : <p className="verdict-line ghost">Reading both repos…</p>}

      {(verdict?.pickA?.length > 0 || verdict?.pickB?.length > 0) && (
        <div className="verdict-picks">
          <div className="pick a">
            <span className="mono">Pick <b>{a.name}</b> if</span>
            <ul>{verdict.pickA.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
          <div className="pick b">
            <span className="mono">Pick <b>{b.name}</b> if</span>
            <ul>{verdict.pickB.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        </div>
      )}

      {verdict?.dimensions?.length > 0 && (
        <div className="verdict-dims">
          {verdict.dimensions.map((d) => (
            <div key={d.name} className={`dim ${d.winner}`}>
              <span className="mono dim-name">{d.name}</span>
              <b>{winnerName(d.winner)}</b>
              {d.note && <small>{d.note}</small>}
            </div>
          ))}
        </div>
      )}

      {verdict?.differences?.length > 0 && (
        <div className="verdict-diffs">
          <span className="mono ai-kicker">KEY DIFFERENCES</span>
          <ol>{verdict.differences.map((x) => <li key={x}>{x}</li>)}</ol>
        </div>
      )}

      {verdict?.migration && (
        <p className="verdict-migrate">
          <span className="hand">moving from {a.name} to {b.name}?</span>
          {verdict.migration}
        </p>
      )}

      {children}
    </section>
  );
}
