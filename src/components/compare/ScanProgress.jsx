const STEPS = [
  { id: 'meta', label: 'Repo info' },
  { id: 'tree', label: 'File tree' },
  { id: 'graph', label: 'Import graph' },
];
const ORDER = { idle: -1, meta: 0, tree: 1, graph: 2, done: 3 };

/** Live, per-side scan checklist shown while both repos are analyzed. */
export default function ScanProgress({ a, b, progress, aiState }) {
  return (
    <section className="scan" aria-live="polite">
      <div className="scan-sides">
        {[['a', a], ['b', b]].map(([side, name]) => {
          const p = progress[side] || { step: 'idle' };
          const at = ORDER[p.step] ?? -1;
          return (
            <div key={side} className={`scan-side ${side}`}>
              <span className="mono ai-kicker">{side.toUpperCase()}</span>
              <h3 className="mono">{name}</h3>
              <ol>
                {STEPS.map((s, i) => {
                  const state = at > i ? 'done' : at === i ? 'run' : 'wait';
                  const pct = s.id === 'graph' && p.total ? Math.round((p.done / p.total) * 100) : null;
                  return (
                    <li key={s.id} className={state}>
                      <span className="scan-dot" aria-hidden="true">{state === 'done' ? '✓' : ''}</span>
                      <span>{s.label}</span>
                      {state === 'run' && pct != null && <span className="mono muted">{p.done}/{p.total} files</span>}
                      {state === 'run' && pct != null && <span className="scan-bar"><i style={{ width: `${pct}%` }} /></span>}
                    </li>
                  );
                })}
              </ol>
            </div>
          );
        })}
      </div>
      <div className={`scan-ai mono ${aiState}`}>
        <span className="scan-dot" aria-hidden="true" />
        {aiState === 'run' ? 'Writing the verdict…' : 'Verdict comes next'}
      </div>
    </section>
  );
}
