const PALETTE = ['#7c8cff', '#c79bff', '#7fb4ff', '#d9f7ee', '#ffb347', '#6f9a14', '#ff7a8a', '#4de3a1'];

/** Stacked bar of languages by bytes, top 7 + "other". */
export default function LanguageBar({ languages }) {
  const entries = Object.entries(languages || {});
  const total = entries.reduce((s, [, v]) => s + v, 0);
  if (!total) return null;
  let parts = entries.map(([k, v]) => ({ k, pct: (v / total) * 100 }));
  if (parts.length > 7) {
    const rest = parts.slice(7).reduce((s, p) => s + p.pct, 0);
    parts = [...parts.slice(0, 7), { k: 'Other', pct: rest }];
  }
  return (
    <div className="langs">
      <div className="langbar" role="img" aria-label={parts.map((p) => `${p.k} ${p.pct.toFixed(1)}%`).join(', ')}>
        {parts.map((p, i) => <i key={p.k} style={{ width: `${p.pct}%`, background: PALETTE[i % PALETTE.length] }} />)}
      </div>
      <ul className="langkey mono">
        {parts.map((p, i) => (
          <li key={p.k}><i style={{ background: PALETTE[i % PALETTE.length] }} />{p.k} <span>{p.pct.toFixed(1)}%</span></li>
        ))}
      </ul>
    </div>
  );
}
