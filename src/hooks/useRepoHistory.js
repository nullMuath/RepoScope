import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { describePath, pickGraphFiles } from '../lib/analyzer';
import { createLinkReader, loadHistory } from '../lib/history';
import { aliveAt, lifetimes, milestones, versionsAt } from '../lib/timeline';

const MAX_GHOSTS = 160;       // deleted files drawn on the graph, longest-lived first
const MARK_STEPS = 3;         // how long "added" / "deleted" marks stay while scrubbing
const DWELL = { quiet: 420, notable: 1300 }; // ms per step while playing: slow down when something happens
const FULL_READ_LIMIT = 500;  // small histories: read every version, so links are exact at every step

const IDLE = { phase: 'idle', progress: null, error: null, timeline: null };

/**
 * The graph's time machine. Nothing is fetched until the slider is touched.
 * `view` describes the graph at the current step; `on` is false at "today", where the normal graph takes over.
 */
export function useRepoHistory({ owner, name, repo, branch, tree, graph, hideTests, hideConfig }) {
  const [state, setState] = useState(IDLE);
  const [frac, setFrac] = useState(1);        // slider position while the history is still loading
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [linksVersion, setLinksVersion] = useState(0);
  const pending = useRef({ frac: 1, play: false });
  const loader = useRef(null);
  const links = useRef(new Map()); // step -> graph with the real imports at that step

  const sha = branch?.commitSha;
  useEffect(() => {
    setState(IDLE);
    setFrac(1);
    setPlaying(false);
    links.current = new Map();
    return () => { loader.current?.abort(); loader.current = null; };
  }, [owner, name, sha]);

  const { timeline } = state;
  const ready = state.phase === 'ready' && Boolean(graph);
  const last = timeline ? timeline.steps.length - 1 : 0;

  const load = useCallback(() => {
    if (loader.current) return;
    const ac = new AbortController();
    loader.current = ac;
    setState({ ...IDLE, phase: 'loading' });
    loadHistory({
      owner, name, branch, fileCount: tree?.fileCount, signal: ac.signal,
      onProgress: (progress) => { if (!ac.signal.aborted) setState((s) => ({ ...s, progress })); },
    }).then((data) => {
      if (ac.signal.aborted) return;
      const end = data.steps.length - 1;
      setT(pending.current.play ? 0 : Math.round(pending.current.frac * end));
      setPlaying(pending.current.play && end > 0);
      setState({ ...IDLE, phase: 'ready', timeline: data });
    }).catch((error) => {
      if (ac.signal.aborted) return;
      loader.current = null; // allow a retry
      setFrac(1);
      setState({ ...IDLE, phase: 'error', error });
    });
  }, [owner, name, branch, tree]);

  /* ---------- which files can ever appear ---------- */
  const model = useMemo(() => {
    if (!ready) return null;
    const life = lifetimes(timeline.steps);
    const headNodes = new Map(graph.nodes.map((n) => [n.id, n]));
    const span = (l) => l.spans.reduce((sum, [a, b]) => sum + Math.min(b, last + 1) - a, 0);
    const ghosts = pickGraphFiles([...life.keys()])
      .filter((p) => !headNodes.has(p) && !aliveAt(life.get(p), last))
      .sort((a, b) => span(life.get(b)) - span(life.get(a)))
      .slice(0, MAX_GHOSTS)
      .map((p) => ({ ...describePath(p), fanIn: 0, fanOut: 0, imports: [], importedBy: [], isGhost: true, life: life.get(p) }));
    const nodes = new Map([...headNodes, ...ghosts.map((g) => [g.id, g])]);
    const onGraph = (p) => nodes.has(p);
    return {
      life, nodes, ghosts, onGraph,
      milestones: milestones(timeline, onGraph),
    };
  }, [ready, timeline, graph, last]);

  const shows = useCallback((n) => !(hideTests && n.isTest) && !(hideConfig && n.isConfig), [hideTests, hideConfig]);
  const ghosts = useMemo(() => (model ? model.ghosts.filter(shows) : []), [model, shows]);

  const on = Boolean(model) && last > 0 && t < last;

  /* ---------- the graph at step t ---------- */
  const view = useMemo(() => {
    if (!on) return null;
    const alive = new Set();
    const marks = new Map();
    for (const [id, n] of model.nodes) {
      const life = model.life.get(id);
      if (!life || !shows(n)) continue;
      if (aliveAt(life, t)) {
        alive.add(id);
        if (life.touched.includes(t)) marks.set(id, 'mod');
        if (!life.movedFrom && t > 0 && life.spans.some(([a]) => a > 0 && a <= t && a > t - MARK_STEPS)) marks.set(id, 'born');
      } else if (!life.movedTo) {
        const end = Math.max(-1, ...life.spans.map(([, b]) => b).filter((b) => b <= t));
        if (end >= 0 && end > t - MARK_STEPS) marks.set(id, 'gone');
      }
    }
    // exact links if this step was read, otherwise the closest later one (today's graph always is)
    let from = last;
    for (const k of links.current.keys()) if (k >= t && k < from) from = k;
    const source = links.current.get(from) || graph;
    const edges = source.edges.filter((e) => alive.has(e.source) && alive.has(e.target));
    const nodes = new Map();
    for (const id of [...alive, ...marks.keys()]) {
      if (!nodes.has(id)) nodes.set(id, { ...model.nodes.get(id), imports: [], importedBy: [], fanIn: 0, fanOut: 0 });
    }
    for (const e of edges) {
      const a = nodes.get(e.source), b = nodes.get(e.target);
      a.imports.push(e.target); a.fanOut++;
      b.importedBy.push(e.source); b.fanIn++;
    }
    return { t, alive, marks, edges, nodes, exact: from === t };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, model, t, last, graph, shows, linksVersion]);

  /* ---------- real links: read the files as they were ---------- */
  const readLinks = useMemo(() => {
    if (!model) return null;
    const { steps } = timeline;
    const reader = createLinkReader({ owner, name, repo, branch, steps, headVersions: versionsAt(steps, last) });
    return async (step, signal) => {
      if (step >= last || links.current.has(step)) return;
      const versions = new Map([...versionsAt(steps, step)].filter(([p]) => model.nodes.has(p)));
      const g = await reader(step, versions, signal);
      if (!g || signal.aborted) return;
      links.current.set(step, g);
      setLinksVersion((v) => v + 1);
    };
  }, [model, timeline, owner, name, repo, branch, last]);

  // where the slider rests
  useEffect(() => {
    if (!readLinks || !on || playing) return undefined;
    const ac = new AbortController();
    const id = setTimeout(() => readLinks(t, ac.signal).catch(() => {}), 350);
    return () => { clearTimeout(id); ac.abort(); };
  }, [readLinks, on, playing, t]);

  // quietly in the background: a few key steps first, then every step if the history is small.
  // Skipped for private repos, where each file costs an API call.
  useEffect(() => {
    if (!readLinks || repo.private || last < 1) return undefined;
    const ac = new AbortController();
    const key = [...new Set([0, 1, 2, 3, 4, 5, 6, 7].map((i) => Math.round((i * last) / 8)))];
    const beforeDeletes = timeline.steps.flatMap((s, i) => (i && s.del.some(model.onGraph) ? [i - 1] : [])).slice(-6);
    const versionCount = timeline.steps.reduce((n, s) => n + [...s.add, ...s.mod].filter(([p]) => model.onGraph(p)).length, 0);
    const all = versionCount <= FULL_READ_LIMIT ? timeline.steps.map((_, i) => i) : [];
    (async () => {
      for (const step of [...key, ...beforeDeletes, ...all]) {
        if (ac.signal.aborted) return;
        try { await readLinks(step, ac.signal); } catch { return; }
      }
    })();
    return () => ac.abort();
  }, [readLinks, repo.private, last, timeline, model]);

  /* ---------- playback ---------- */
  const step = timeline?.steps[Math.min(t, last)] || null;
  const notable = Boolean(model && step && (step.feat || step.del.some(model.onGraph) || timeline.branches.some((b) => !b.open && b.to === t)));
  useEffect(() => {
    if (!playing || !ready) return undefined;
    if (t >= last) { setPlaying(false); return undefined; }
    const id = setTimeout(() => setT(t + 1), (notable ? DWELL.notable : DWELL.quiet) / speed);
    return () => clearTimeout(id);
  }, [playing, ready, t, last, notable, speed]);

  const goTo = useCallback((i) => { setPlaying(false); setT(Math.max(0, Math.min(last, i))); }, [last]);
  const scrubTo = useCallback((f) => { // before the history is loaded the slider works on a 0..1 scale
    setFrac(f);
    pending.current = { frac: f, play: false };
    load();
  }, [load]);
  const togglePlay = useCallback(() => {
    if (state.phase !== 'ready') {
      pending.current = { frac: 0, play: true };
      setFrac(0);
      load();
      return;
    }
    if (last < 1) return;
    if (!playing && t >= last) setT(0);
    setPlaying(!playing);
  }, [state.phase, load, last, playing, t]);
  const today = useCallback(() => { setPlaying(false); setT(last); }, [last]);

  return {
    ...state, ready: Boolean(model), on, view, model, ghosts, step, t, last, frac, playing, speed,
    goTo, scrubTo, togglePlay, today, setSpeed, pause: () => setPlaying(false),
  };
}
