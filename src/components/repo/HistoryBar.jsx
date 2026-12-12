import { useMemo, useState } from 'react';
import { friendly } from '../../services/errors';
import { num } from '../../lib/format';

export const fmtDay = (d) => new Date(d).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' });
const SPEEDS = [0.5, 1, 2, 4];
const LANES = 3;

/** Merged and open branches as arcs over the track. Overlapping ones move up a lane; leftovers are skipped. */
function layBranches(branches, last) {
  const free = Array(LANES).fill(-1);
  const out = [];
  for (const b of [...branches].sort((a, z) => a.from - z.from || z.to - a.to)) {
    const lane = free.findIndex((end) => end <= b.from);
    if (lane < 0) continue;
    free[lane] = Math.max(b.to, b.from + last * 0.012);
    out.push({ ...b, lane });
  }
  return out;
}

/** The slider under the graph: drag it and the repo rebuilds itself commit by commit. */
export default function HistoryBar({ hist, disabled, onMove }) {
  const { phase, timeline, t, last, step, playing } = hist;
  const [tip, setTip] = useState(null); // step index under the pointer
  const ready = hist.ready;
  const loading = phase === 'loading' || (phase === 'ready' && !ready);
  const single = ready && last < 1;

  const arcs = useMemo(() => (timeline && last > 0 ? layBranches(timeline.branches, last) : []), [timeline, last]);
  const ticks = useMemo(() => (ready ? hist.model.milestones.filter((m) => m.kind === 'feat' || m.kind === 'del') : []), [ready, hist.model]);
  const pct = (i) => (last ? (i / last) * 100 : 100);
  const move = (fn) => { onMove?.(); fn(); };

  const { progress } = hist;
  // while playing, name the last notable thing: every commit title would flash by too fast to read
  const lastBig = playing && ready ? hist.model.milestones.filter((m) => m.t <= t).at(-1) : null;
  const total = timeline ? `${timeline.sampled ? '~' : ''}${num(timeline.commitCount)}` : '';

  let label;
  if (phase === 'error') label = <><span className="hb-err">{friendly(hist.error)}</span> <button type="button" className="hb-link" onClick={hist.togglePlay}>Try again</button></>;
  else if (loading) label = progress?.stage === 'files' ? `Rebuilding the repo at each commit… ${progress.done}/${progress.total}` : 'Reading the commit history…';
  else if (single) label = <><b>Today</b> · this branch only has one commit, so there is nothing to replay yet</>;
  else if (!ready) label = <><b>Today</b> · press play, or drag back to day one</>;
  else if (t >= last) label = <><b>Today</b> · {total} commits · drag back to day one</>;
  else label = <><b>{fmtDay(step.date)}</b> · {timeline.sampled ? `step ${t + 1}/${last + 1}` : `commit ${num(step.n)}/${total}`} · {playing ? lastBig?.text : <>{step.sha.slice(0, 7)} “{step.title}” by @{step.who}</>}</>;

  const tipStep = tip != null && ready ? timeline.steps[tip] : null;

  return (
    <div className={`hb ${disabled ? 'is-disabled' : ''}`} role="group" aria-label="Commit history">
      <button type="button" className="hb-play" onClick={() => move(hist.togglePlay)} disabled={disabled || loading || single} aria-label={playing ? 'Pause' : 'Play history'} title={playing ? 'Pause' : 'Play the history'}>
        {loading ? <i className="hb-spin" /> : playing ? '❚❚' : '▶'}
      </button>

      <div className="hb-mid">
        <div
          className="hb-track"
          onPointerMove={(e) => {
            if (!ready || !last) return;
            const r = e.currentTarget.getBoundingClientRect();
            setTip(Math.max(0, Math.min(last, Math.round(((e.clientX - r.left - 11) / (r.width - 22)) * last))));
          }}
          onPointerLeave={() => setTip(null)}
        >
          <div className="hb-marks" aria-hidden="true">
            {ticks.map((m) => <i key={`${m.kind}${m.t}`} className={m.kind} style={{ left: `${pct(m.t)}%` }} />)}
            {loading && progress && <i className="hb-load" style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }} />}
          </div>
          <input
            type="range"
            min={0}
            max={ready ? Math.max(1, last) : 1000}
            value={ready ? (single ? 1 : t) : Math.round(hist.frac * 1000)}
            disabled={disabled || single}
            aria-label="Commit"
            aria-valuetext={ready && step ? `${fmtDay(step.date)}, ${step.title}` : 'Today'}
            onChange={(e) => { const v = +e.target.value; move(() => (ready ? hist.goTo(v) : hist.scrubTo(v / 1000))); }}
          />
          {arcs.length > 0 && (
            <div className="hb-arcs">
              {arcs.map((b, i) => (
                <button
                  key={`${b.name}${i}`}
                  type="button"
                  tabIndex={-1}
                  className={`${b.open ? 'open' : ''} ${t >= b.from && t <= b.to && t < last ? 'on' : ''}`}
                  style={{ left: `${pct(b.from)}%`, width: `max(8px, ${pct(b.to) - pct(b.from)}%)`, bottom: b.lane * 6 }}
                  onClick={() => move(() => hist.goTo(b.open ? b.from : b.to))}
                  title={`${b.name} · ${b.commits} commit${b.commits === 1 ? '' : 's'} · ${b.open ? 'not merged yet, click to see where it started' : 'click to see the merge'}`}
                  disabled={disabled}
                />
              ))}
            </div>
          )}
          {tipStep && !playing && tip !== t && (
            <div className="hb-tip mono" style={{ left: `clamp(120px, ${pct(tip)}%, calc(100% - 120px))` }}>
              <b>{fmtDay(tipStep.date)}</b> {tipStep.title}
            </div>
          )}
        </div>
      </div>

      {ready && !single && (
        <div className="hb-acts mono">
          <button type="button" className="speed" onClick={() => hist.setSpeed(SPEEDS[(SPEEDS.indexOf(hist.speed) + 1) % SPEEDS.length])} disabled={disabled} title="Playback speed" aria-label={`Playback speed ${hist.speed}x`}>{hist.speed}×</button>
          <button type="button" onClick={() => move(hist.today)} disabled={disabled || !hist.on} title="Back to the current version">Today</button>
        </div>
      )}
      <p className="hb-label mono" aria-live={playing ? 'off' : 'polite'}>{label}</p>
    </div>
  );
}
