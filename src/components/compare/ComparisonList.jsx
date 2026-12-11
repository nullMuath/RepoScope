import { Link } from 'react-router-dom';
import { compareUrl } from '../../lib/compareUrl';
import { scoreboard } from '../../lib/compareMetrics';
import { ago } from '../../lib/format';

/** Grid of saved comparisons. Used on Compare (history) and in Library. */
export default function ComparisonList({ items, onRemove, limit }) {
  const shown = limit ? items.slice(0, limit) : items;
  return (
    <div className="cmp-history">
      {shown.map((item) => {
        const { a, b } = item.snapshot || {};
        if (!a || !b) return null;
        let score = null;
        try { score = scoreboard(a, b); } catch { /* old snapshot shape */ }
        return (
          <article key={item.id} className="cmp-hist-card grain">
            <Link className="cmp-hist-link" to={compareUrl(a.fullName, b.fullName)}>
              <span className="cmp-hist-avs">
                <img src={a.avatar} alt="" />
                <img src={b.avatar} alt="" />
              </span>
              <span className="cmp-hist-names">
                <b className="cmp-win-a">{a.name}</b>
                <span className="muted mono"> vs </span>
                <b className="cmp-win-b">{b.name}</b>
              </span>
            </Link>
            {item.verdict?.verdict
              ? <p>{item.verdict.verdict}</p>
              : <p className="muted">No AI verdict yet.</p>}
            <div className="cmp-hist-foot mono">
              {score && <span><span className="cmp-win-a">{score.winsA}</span> – <span className="cmp-win-b">{score.winsB}</span></span>}
              <span className="muted">{ago(item.updated_at)}</span>
              {onRemove && (
                <button className="chip" onClick={() => onRemove(item)} title="Delete comparison">Delete</button>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
