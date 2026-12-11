/**
 * Bar lengths so that a longer bar always means "better".
 * For lower-is-better rows the smaller value gets the full bar.
 */
function barWidths(r) {
  const va = Math.abs(r.va ?? 0);
  const vb = Math.abs(r.vb ?? 0);
  const pct = (x) => Math.max(3, Math.round(x * 100));
  if (r.better === 'low') {
    const min = Math.min(va, vb);
    return [va === 0 ? 100 : pct(min / va), vb === 0 ? 100 : pct(min / vb)];
  }
  const max = Math.max(va, vb) || 1;
  return [pct(va / max), pct(vb / max)];
}

/** Butterfly scoreboard: A's bar grows left, B's grows right, winners light up. */
export default function Scoreboard({ a, b, board }) {
  return (
    <section className="sb">
      <header className="sb-head mono">
        <span className="cmp-win-a">● {a.name}</span>
        <span className="muted">SCOREBOARD</span>
        <span className="cmp-win-b">{b.name} ●</span>
      </header>
      {board.groups.map((g) => (
        <div key={g.title} className="sb-group">
          <span className="sb-group-title mono">{g.title}</span>
          {g.rows.map((r) => {
            const [wa, wb] = barWidths(r);
            return (
              <div key={r.id} className={`sb-row${r.better ? '' : ' neutral'}`}>
                <span className={`sb-val a mono${r.win === 'a' ? ' win' : ''}`}>{r.fmt(r.va)}</span>
                <span className={`sb-bar a${r.win === 'a' ? ' win' : ''}`}><i style={{ width: `${wa}%` }} /></span>
                <span className="sb-label">
                  {r.label}
                  {r.hint && <small>{r.hint}</small>}
                </span>
                <span className={`sb-bar b${r.win === 'b' ? ' win' : ''}`}><i style={{ width: `${wb}%` }} /></span>
                <span className={`sb-val b mono${r.win === 'b' ? ' win' : ''}`}>{r.fmt(r.vb)}</span>
              </div>
            );
          })}
        </div>
      ))}
      <p className="sb-foot mono muted">Longer bar = better. Grey rows are differences, not wins. Within 5% counts as a tie.</p>
    </section>
  );
}
