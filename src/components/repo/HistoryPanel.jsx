import { useEffect, useRef, useState } from 'react';
import { getLastCommitOf, githubUrl } from '../../services/github';
import { num } from '../../lib/format';
import { stepSize } from '../../lib/timeline';
import { fmtDay } from './HistoryBar';

const LIST_CAP = 40;
const LIVE_CAP = 30;
const SETTLE_MS = 180; // dragging past commits keeps the old details until the slider rests
const nameOf = (p) => p.slice(p.lastIndexOf('/') + 1);
const dirOf = (p) => p.slice(0, p.lastIndexOf('/') + 1);

/** One group of files. Files that are on the graph can be clicked, the rest (docs, images, locks) are just listed. */
function Files({ label, kind, paths, hist, onSelect, note }) {
  const [all, setAll] = useState(false);
  if (!paths.length) return null;
  const sorted = [...paths].sort((a, b) => Number(hist.view.nodes.has(b)) - Number(hist.view.nodes.has(a)));
  const shown = all ? sorted : sorted.slice(0, LIST_CAP);
  return (
    <div className="sg-group">
      <span className={`mono sg-kicker hp-k ${kind}`}>{label} · {num(paths.length)}</span>
      <ul className="sg-rows">
        {shown.map((p) => (
          <li key={p}>
            <button type="button" onClick={() => onSelect(p)} disabled={!hist.view.nodes.has(p)} title={p}>
              <span className="sg-row-label mono"><i className={`hp-dot ${kind}`} /><span><em>{dirOf(p)}</em>{nameOf(p)}</span></span>
              {note?.(p)}
            </button>
          </li>
        ))}
      </ul>
      {sorted.length > shown.length && <button type="button" className="hb-link mono" onClick={() => setAll(true)}>show all {num(sorted.length)}</button>}
    </div>
  );
}

/** The history as it was when the slider last rested, so the details don't flash by while dragging. */
function useSettled(hist) {
  const [settled, setSettled] = useState(hist);
  useEffect(() => {
    if (hist.playing || hist.t === settled.t) { setSettled(hist); return undefined; }
    const id = setTimeout(() => setSettled(hist), SETTLE_MS);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hist.view, hist.playing]);
  return settled;
}

/** While playing: nothing is replaced, the numbers count and the list only grows when something notable happens. */
function LiveView({ hist }) {
  const { step, t, view, model } = hist;
  const soFar = model.milestones.filter((m) => m.t <= t).reverse();
  return (
    <div className="sg-pane hp-pane">
      <div className="hp-commit">
        <h3>{new Date(step.date).toLocaleDateString('en', { month: 'long', year: 'numeric' })}</h3>
        <p className="mono">Pause to see what changed in a commit.</p>
      </div>
      <div className="sg-ov-metrics hp-metrics hp-live">
        <div className="sg-ov-metric"><b>{num(step.total)}</b><span className="mono">files</span></div>
        <div className="sg-ov-metric"><b>{num(view.edges.length)}</b><span className="mono">links</span></div>
      </div>
      <div className="sg-group">
        <span className="mono sg-kicker">So far</span>
        <ul className="hp-miles">
          {soFar.slice(0, LIVE_CAP).map((m) => <MilestoneRow key={`${m.kind}${m.t}${m.text}`} m={m} hist={hist} className="hp-in" />)}
        </ul>
      </div>
    </div>
  );
}

function CommitView({ hist, owner, name, onSelect }) {
  const { step, t, timeline, view } = hist;
  const around = timeline.branches.filter((b) => b.from <= t && t <= b.to);
  const size = stepSize(timeline.steps, t);
  const quiet = !step.add.length && !step.del.length && !step.ren.length && !step.mod.length;
  return (
    <div className="sg-pane hp-pane">
      <div className="hp-commit">
        <div className="sg-tags mono">
          {t === 0 && <span className="t-entry">day one</span>}
          {step.feat === step.title && <span className="hp-t feat">new feature</span>}
          {timeline.branches.filter((b) => !b.open && b.to === t).map((b) => <span key={b.name} className="hp-t br">merged {b.name}</span>)}
        </div>
        <h3>{step.title}</h3>
        {step.feat && step.feat !== step.title && <p className="hp-feat">✦ New: {step.feat}</p>}
        <p className="mono">@{step.who} · {fmtDay(step.date)} · <a href={`https://github.com/${owner}/${name}/commit/${step.sha}`} target="_blank" rel="noreferrer">{step.sha.slice(0, 7)} ↗</a></p>
        {size > 1 && <p className="mono">This step sums up {size} commits, ending with this one.</p>}
      </div>
      <div className="sg-ov-metrics hp-metrics">
        <div className="sg-ov-metric"><b>{num(step.total)}</b><span className="mono">files</span></div>
        <div className="sg-ov-metric"><b>{num(view.edges.length)}</b><span className="mono">links</span></div>
        <div className="sg-ov-metric hp-add"><b>+{num(step.add.length)}</b><span className="mono">added</span></div>
        <div className="sg-ov-metric hp-del"><b>−{num(step.del.length)}</b><span className="mono">deleted</span></div>
      </div>

      <Files label="Deleted" kind="del" paths={step.del} hist={hist} onSelect={onSelect} />
      <Files label="Added" kind="feat" paths={step.add.map(([p]) => p)} hist={hist} onSelect={onSelect} />
      <Files label="Moved" kind="ren" paths={step.ren.map(([, to]) => to)} hist={hist} onSelect={onSelect}
        note={(p) => <small className="mono hp-from">was {step.ren.find((r) => r[1] === p)[0]}</small>} />
      <Files label="Changed" kind="mod" paths={step.mod.map(([p]) => p)} hist={hist} onSelect={onSelect} />
      {quiet && <p className="sg-none">No files changed here.</p>}

      {around.length > 0 && (
        <div className="sg-group">
          <span className="mono sg-kicker hp-k br">Branches at this point · {around.length}</span>
          <ul className="sg-rows">
            {around.slice(0, 12).map((b, i) => (
              <li key={`${b.name}${i}`}>
                <button type="button" onClick={() => hist.goTo(b.open ? b.from : b.to === t ? b.from : b.to)} title={b.title || b.name}>
                  <span className="sg-row-label mono"><i className="hp-dot br" /><span>{b.name}</span></span>
                  <small className="mono hp-from">{b.open ? `open, ${b.commits} ahead` : b.to === t ? `merged, ${b.commits} commit${b.commits === 1 ? '' : 's'}` : `merged ${fmtDay(timeline.steps[b.to].date)}`}</small>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {step.commits.length > 0 && (
        <div className="sg-group">
          <span className="mono sg-kicker">Also in this step · {step.commits.length + step.more}</span>
          <ul className="hp-msgs mono">
            {step.commits.map(([sha, title]) => <li key={sha}><span>{sha}</span>{title}</li>)}
            {step.more > 0 && <li>and {step.more} more</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function MilestoneRow({ m, hist, className }) {
  return (
    <li className={className}>
      <button type="button" onClick={() => hist.goTo(m.t)}>
        <i className={`hp-dot ${m.kind}`} />
        <span><b>{m.text}</b>
          <small className="mono">{fmtDay(hist.timeline.steps[m.t].date)} · {{ start: 'day one', feat: m.count ? `feature, +${m.count} file${m.count === 1 ? '' : 's'}` : 'feature', del: 'deleted', br: m.sub }[m.kind]}</small>
        </span>
      </button>
    </li>
  );
}

function Milestones({ hist }) {
  const list = hist.model.milestones;
  const ref = useRef(null);
  const current = list.reduce((best, m, i) => (m.t <= hist.t ? i : best), 0);
  useEffect(() => { ref.current?.querySelector('.now')?.scrollIntoView({ block: 'nearest' }); }, [current]);
  return (
    <div className="sg-pane hp-pane" ref={ref}>
      <ul className="hp-miles">
        {list.map((m, i) => (
          <MilestoneRow key={`${m.kind}${m.t}${m.text}`} m={m} hist={hist} className={i === current ? 'now' : m.t > hist.t ? 'later' : ''} />
        ))}
      </ul>
    </div>
  );
}

function FileStory({ node, hist, owner, name, onSelect, onOpenFile }) {
  const { steps } = hist.timeline;
  const life = hist.model.life.get(node.id);
  const alive = hist.view.alive.has(node.id);
  const gone = !alive && !life.movedTo;
  const [killer, setKiller] = useState(null); // the exact commit that deleted it
  useEffect(() => {
    setKiller(null);
    if (!gone || !node.isGhost) return undefined;
    const ac = new AbortController();
    getLastCommitOf(owner, name, steps.at(-1).sha, node.path, { signal: ac.signal }).then(setKiller).catch(() => {});
    return () => ac.abort();
  }, [gone, node.path, node.isGhost, owner, name, steps]);
  const ends = life.spans.filter(([, b]) => b < Infinity).map(([, b]) => b);
  const events = [
    ...life.spans.map(([a]) => ({ t: a, kind: 'feat', text: life.movedFrom && a > 0 ? `moved from ${life.movedFrom}` : a === 0 ? 'there since day one' : 'added' })),
    ...life.touched.map((t) => ({ t, kind: 'mod', text: 'changed' })),
    ...ends.map((t) => ({ t, kind: life.movedTo ? 'ren' : 'del', text: life.movedTo ? `moved to ${life.movedTo}` : 'deleted' })),
  ].sort((a, b) => a.t - b.t);
  // the last commit where this version of the file existed
  const shaStep = alive ? hist.t : Math.max(0, (ends.filter((b) => b <= hist.t).at(-1) ?? ends[0] ?? hist.t) - 1);
  return (
    <div className="sg-pane hp-pane">
      <div className="sg-id">
        <span className="sg-ext mono" style={{ '--c': alive ? '#c79bff' : '#ff7a8a' }}>{(node.name.includes('.') ? node.name.split('.').pop() : 'file').slice(0, 4)}</span>
        <div className="sg-id-text"><h3 className="mono" title={node.path}>{node.name}</h3><p className="mono" title={node.path}>{dirOf(node.path) || 'repo root'}</p></div>
      </div>
      {gone && ends.length > 0 && (
        <p className="flag r">
          {killer
            ? <>Deleted on {fmtDay(killer.date)} by @{killer.who} in <a href={`https://github.com/${owner}/${name}/commit/${killer.sha}`} target="_blank" rel="noreferrer">“{killer.title}” ↗</a></>
            : <>Deleted by {fmtDay(steps[ends.at(-1)].date)}.</>}
        </p>
      )}
      {!alive && life.movedTo && <p className="flag o">Moved to {life.movedTo}</p>}
      <div className="hp-acts">
        <a className="btn sm" href={githubUrl(owner, name, steps[shaStep].sha, node.path)} target="_blank" rel="noreferrer">See this version ↗</a>
        {!node.isGhost && <button type="button" className="btn sm" onClick={() => onOpenFile(node.path)}>Open today’s code</button>}
      </div>
      {alive && [['Used by', node.importedBy], ['Imports', node.imports]].map(([label, list]) => (
        <div key={label} className="sg-group">
          <span className="mono sg-kicker">{label} back then · {list.length}</span>
          {list.length === 0 ? <p className="sg-none">none</p> : (
            <ul className="sg-rows">{list.map((p) => (
              <li key={p}><button type="button" onClick={() => onSelect(p)} title={p}><span className="sg-row-label mono"><span><em>{dirOf(p)}</em>{nameOf(p)}</span></span><span aria-hidden="true">↗</span></button></li>
            ))}</ul>
          )}
        </div>
      ))}
      <div className="sg-group">
        <span className="mono sg-kicker">Its history · {events.length}</span>
        <ul className="hp-miles">
          {events.map((e) => (
            <li key={`${e.kind}${e.t}`} className={e.t === hist.t ? 'now' : e.t > hist.t ? 'later' : ''}>
              <button type="button" onClick={() => hist.goTo(e.t)}>
                <i className={`hp-dot ${e.kind}`} />
                <span><b>{e.text}</b><small className="mono">{stepSize(steps, e.t) > 1 ? `by ${fmtDay(steps[e.t].date)}` : `${fmtDay(steps[e.t].date)} · ${steps[e.t].title}`}</small></span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Right-hand panel while the slider is in the past. */
export default function HistoryPanel({ hist, owner, name, selectedId, onSelect, onOpenFile }) {
  const [tab, setTab] = useState('commit');
  const settled = useSettled(hist);
  const node = selectedId ? hist.view.nodes.get(selectedId) || hist.model.nodes.get(selectedId) : null;
  return (
    <>
      <div className="sg-ctrl-head mono">
        <span>{node ? 'FILE HISTORY' : 'HISTORY'}</span>
        {node
          ? <button type="button" className="btn sm" onClick={() => onSelect(null)} aria-label="Back to the commit">✕</button>
          : <button type="button" className="btn sm" onClick={hist.today}>Back to today</button>}
      </div>
      <div className="sg-intel-body">
        {node ? <FileStory node={node} hist={hist} owner={owner} name={name} onSelect={onSelect} onOpenFile={onOpenFile} /> : (
          <>
            <div className="sg-tabs" role="tablist" aria-label="History">
              <button type="button" role="tab" aria-selected={tab === 'commit'} className={tab === 'commit' ? 'on' : ''} onClick={() => setTab('commit')}>{hist.playing ? 'Now playing' : 'What changed'}</button>
              <button type="button" role="tab" aria-selected={tab === 'miles'} className={tab === 'miles' ? 'on' : ''} onClick={() => setTab('miles')}>Milestones <em className="mono">{hist.model.milestones.length}</em></button>
            </div>
            {tab === 'miles' ? <Milestones hist={hist} />
              : hist.playing ? <LiveView hist={hist} />
              : <CommitView hist={settled} owner={owner} name={name} onSelect={onSelect} />}
          </>
        )}
      </div>
    </>
  );
}
