import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import * as d3 from 'd3';
import { analyzeRepoGraph } from '../../lib/analyzer';
import { getExt } from '../../lib/highlight';
import { num } from '../../lib/format';
import { getFileText } from '../../services/github';
import { askAboutFile, askRepoFlow, demoAskAboutFile } from '../../services/ai';
import { localFlow, rankFiles } from '../../lib/flow';
import { friendly } from '../../services/errors';
import { useAuth } from '../../hooks/useAuth';
import { parseRef } from '../../lib/refs';
import { Spinner } from '../ui/Spinner';
import EmptyState from '../ui/EmptyState';

const LANG_COLORS = {
  TypeScript: '#6ea8fe',
  JavaScript: '#ffc65c',
  CSS: '#c79bff',
  HTML: '#ff7a8a',
  JSON: '#4de3a1',
  Python: '#7fb4ff',
  Other: '#9a97b0',
};
const FOLDER_PALETTE = ['#c79bff', '#7fb4ff', '#d9f7ee', '#4de3a1', '#ffb347', '#7c8cff', '#ff7a8a', '#ffe3a8'];

const GRAPH_PROMPTS = [
  'Walk me through how it works',
  'What does it depend on?',
  'Spot any bugs or edge cases',
];

function langOf(path) {
  const ext = getExt(path);
  if (['ts', 'tsx', 'mts', 'cts'].includes(ext)) return 'TypeScript';
  if (['js', 'jsx', 'mjs', 'cjs'].includes(ext)) return 'JavaScript';
  if (['css', 'scss', 'sass'].includes(ext)) return 'CSS';
  if (['html', 'htm'].includes(ext)) return 'HTML';
  if (ext === 'json') return 'JSON';
  if (ext === 'py') return 'Python';
  return 'Other';
}

const nodeRadius = (n) => 5.5 + Math.sqrt(n.fanIn || 0) * 4.2 + (n.isEntry ? 2 : 0);

/** Render AI text with inline `code`, **bold**, *italic*, and clickable [[file/path]] chips. */
function RichInline({ text, onPickPath }) {
  const paragraphs = String(text || '').split(/\n{2,}/);
  const renderLine = (str) => {
    const tokens = str.split(/(\[\[[^\]]+\]\]|\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g);
    return tokens.map((tok, i) => {
      if (tok.startsWith('[[') && tok.endsWith(']]')) {
        const raw = tok.slice(2, -2).trim();
        const p = parseRef(raw).path;
        return (
          <button key={i} className="inline-file mono" onClick={() => onPickPath?.(p)} title={`Focus ${p}`}>
            {raw}
          </button>
        );
      }
      if (tok.startsWith('**') && tok.endsWith('**')) return <strong key={i}>{tok.slice(2, -2)}</strong>;
      if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) return <em key={i} className="muted">{tok.slice(1, -1)}</em>;
      if (tok.startsWith('`') && tok.endsWith('`')) return <code key={i}>{tok.slice(1, -1)}</code>;
      return <span key={i}>{tok}</span>;
    });
  };
  return (
    <div className="ask-rich">
      {paragraphs.map((para, idx) => (
        <p key={idx}>
          {para.split('\n').map((line, j) => (
            <span key={j}>{j > 0 && <br />}{renderLine(line)}</span>
          ))}
        </p>
      ))}
    </div>
  );
}

/** Generate a crisp 1-line local AI brief immediately when clicking a star so the user gets instant context. */
const BRIEF_QUESTION = 'In two short sentences, in plain English: what does this file do, and why does it matter in this repo? No headings, no lists.';
const HOT_PRELOAD = { demo: 5, live: 3 }; // most-imported files whose summaries load before anyone clicks

function instantBrief(node, text) {
  const name = node.name;
  const dir = node.folder;
  const exportsList = [...(text || '').matchAll(/export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|class|type|interface)\s+([A-Za-z0-9_]+)/g)]
    .map((m) => m[1]);
  const uniq = [...new Set(exportsList)].slice(0, 4);

  let role = `Module in ${dir}`;
  if (name === 'package.json') role = 'Package manifest defining scripts, entry points, and dependencies';
  else if (node.path.includes('vanilla')) role = 'Core framework-agnostic store engine (state, setState, getState, subscribe)';
  else if (node.path.includes('react')) role = 'React hook bindings bridging the store via useSyncExternalStore';
  else if (node.path.includes('middleware')) role = 'Store middleware layer wrapping state updates with extra behavior';
  else if (name.startsWith('index.')) role = `Public entry point re-exporting ${dir}’s API`;
  else if (node.isTest) role = 'Automated test suite verifying behavior and edge cases';
  else if (node.isDead) role = 'Currently unimported by other source files in this graph';
  else if (node.fanIn >= 3) role = `Core hub imported by ${node.fanIn} other files across the repo`;

  const expStr = uniq.length ? ` Exposes ${uniq.map((e) => `\`${e}\``).join(', ')}.` : '';
  return `${role}.${expStr}`;
}

/**
 * Interactive D3 Star Graph:
 * - Top-right ⚙ Settings button opens the floating Graph Settings popover (Color by, Show, Filter, Physics).
 * - Right-side panel is dedicated to Node Intelligence: instant AI brief, connections, and live Ask AI chat!
 * - Floating Guided Tour sits cleanly on top of the graph and flies the camera from star to star.
 */
export default function StarGraph({
  owner, name, repo, branch, tree, repoPaths, demo = false,
  tour: tourProp, tourIndex: tourIndexProp, onTourJump: onTourJumpProp, onTourClose: onTourCloseProp,
  onOpenFile, onStartTour, tourLoading, canUseAI,
}) {
  const { user } = useAuth();
  const svgRef = useRef(null);
  const zoomRef = useRef(null);
  const simRef = useRef(null);
  const simNodesRef = useRef([]);
  const chatScrollRef = useRef(null);

  const [status, setStatus] = useState('loading');
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [graph, setGraph] = useState(null);
  const [error, setError] = useState(null);

  // Settings popover state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [colorBy, setColorBy] = useState('language');
  const [showLabels, setShowLabels] = useState(true);
  const [liveMotion, setLiveMotion] = useState(true);
  const [hideTests, setHideTests] = useState(true);
  const [hideConfig, setHideConfig] = useState(false);
  const [graveyard, setGraveyard] = useState(false);
  const [filterText, setFilterText] = useState('');
  const [spread, setSpread] = useState(60);
  const [linkLen, setLinkLen] = useState(90);
  const [paused, setPaused] = useState(false);

  const [selectedId, setSelectedId] = useState(null);
  const [hovered, setHovered] = useState(null);

  // Embedded Node AI state (per selected file)
  const [fileText, setFileText] = useState('');
  const [aiBrief, setAiBrief] = useState('');
  const [aiMessages, setAiMessages] = useState([]);
  const [aiInput, setAiInput] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState(null);
  const [sideTab, setSideTab] = useState('links'); // file panel: connections | ask AI

  // "Ask the repo": an ordered walk through the files a question is about
  const [flow, setFlow] = useState(null);
  const [flowIdx, setFlowIdx] = useState(0);
  const [flowQ, setFlowQ] = useState('');
  const [flowBusy, setFlowBusy] = useState(false);
  const [flowErr, setFlowErr] = useState('');
  const flowDrawRef = useRef(null);
  const flowMoved = useRef(false);

  // One-paragraph AI summary per file: hot files preload, niche files load when clicked.
  const aiOn = Boolean(demo || user);
  const [briefs, setBriefs] = useState({}); // path -> { status: 'loading' | 'ready' | 'error', text, hot }
  const briefReq = useRef(new Set());

  useEffect(() => {
    const ac = new AbortController();
    setStatus('loading');
    setError(null);
    setSelectedId(null);
    analyzeRepoGraph({ owner, name, repo, branch, tree, onProgress: setProgress, signal: ac.signal })
      .then((res) => {
        setGraph(res);
        setStatus('ready');
      })
      .catch((e) => {
        if (e.name !== 'AbortError') {
          setError(e);
          setStatus('error');
        }
      });
    return () => ac.abort();
  }, [owner, name, repo, branch, tree]);

  const folderColors = useMemo(() => {
    const m = new Map();
    (graph?.folders || []).forEach((f, i) => m.set(f, FOLDER_PALETTE[i % FOLDER_PALETTE.length]));
    return m;
  }, [graph]);

  const langCounts = useMemo(() => {
    const counts = new Map();
    (graph?.nodes || []).forEach((n) => {
      const l = langOf(n.path);
      counts.set(l, (counts.get(l) || 0) + 1);
    });
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [graph]);

  const visible = useMemo(() => {
    if (!graph) return { nodes: [], edges: [] };
    const nodes = graph.nodes.filter((n) => {
      if (hideTests && n.isTest) return false;
      if (hideConfig && n.isConfig) return false;
      return true;
    });
    const set = new Set(nodes.map((n) => n.id));
    const edges = graph.edges.filter((e) => set.has(e.source) && set.has(e.target));
    return { nodes, edges };
  }, [graph, hideTests, hideConfig]);

  // Top hub nodes for the empty-state quick picks
  const topHubs = useMemo(
    () => [...(visible.nodes || [])].sort((a, b) => b.fanIn - a.fanIn || b.fanOut - a.fanOut).slice(0, 6),
    [visible.nodes],
  );

  // a flow (from "Ask the repo") takes over the tour card; otherwise it's the guided tour from the parent
  const tour = flow || tourProp;
  const tourIndex = flow ? flowIdx : tourIndexProp;
  const onTourJump = flow ? (i) => { flowMoved.current = true; setFlowIdx(Math.max(0, Math.min(flow.stops.length - 1, i))); } : onTourJumpProp;
  const onTourClose = flow ? () => { setFlow(null); setFlowIdx(0); setSelectedId(null); } : onTourCloseProp;
  const activeTourStop = tour?.stops?.[tourIndex] || null;
  const focusId = activeTourStop?.path || selectedId;

  const selectedNode = useMemo(
    () => (selectedId ? graph?.nodes.find((n) => n.id === selectedId) : null),
    [graph, selectedId],
  );

  const ensureBrief = useCallback(async (node, hot = false) => {
    if (!aiOn || !node || briefReq.current.has(node.path)) return;
    briefReq.current.add(node.path);
    setBriefs((b) => ({ ...b, [node.path]: { status: 'loading', hot } }));
    try {
      const tn = tree.nodes.get(node.path);
      const res = await getFileText(owner, name, branch.commitSha, node.path, { size: tn?.size, isPrivate: repo.private }).catch(() => null);
      const content = res?.text || '';
      const out = demo
        ? await demoAskAboutFile({ path: node.path, content, question: BRIEF_QUESTION, repoPaths })
        : await askAboutFile({ owner, name, commitSha: branch.commitSha, path: node.path, content, question: BRIEF_QUESTION, repoPaths, history: [] });
      const text = String(out.answer || '').replace(/\n+\s*[_*]*\(?Demo preview[\s\S]*$/i, '').trim();
      setBriefs((b) => ({ ...b, [node.path]: { status: 'ready', text, hot } }));
    } catch {
      setBriefs((b) => ({ ...b, [node.path]: { status: 'error', hot } }));
    }
  }, [aiOn, demo, owner, name, branch.commitSha, repo.private, tree, repoPaths]);

  // new repo / commit: forget cached summaries
  useEffect(() => { briefReq.current = new Set(); setBriefs({}); }, [owner, name, branch.commitSha]);

  // preload the hot files one by one (quietly, so it never fights a click)
  useEffect(() => {
    if (status !== 'ready' || !aiOn) return undefined;
    const hot = topHubs.slice(0, demo ? HOT_PRELOAD.demo : HOT_PRELOAD.live);
    let cancelled = false;
    (async () => {
      for (const node of hot) {
        if (cancelled) return;
        await ensureBrief(node, true);
        await new Promise((r) => setTimeout(r, demo ? 500 : 1500));
      }
    })();
    return () => { cancelled = true; };
  }, [status, aiOn, demo, topHubs, ensureBrief]);

  // clicking any star summarizes it right away (no-op if it was already preloaded)
  useEffect(() => { if (selectedNode) ensureBrief(selectedNode, false); }, [selectedNode, ensureBrief]);

  // Load file text + compute instant AI brief whenever selectedNode changes
  useEffect(() => {
    if (!selectedNode) {
      setFileText('');
      setAiBrief('');
      setAiMessages([]);
      setAiInput('');
      setAiErr(null);
      return;
    }
    setAiMessages([]);
    setAiInput('');
    setAiErr(null);
    setAiBusy(false);
    setSideTab('links');

    const ac = new AbortController();
    const treeNode = tree.nodes.get(selectedNode.path);
    getFileText(owner, name, branch.commitSha, selectedNode.path, {
      size: treeNode?.size,
      isPrivate: repo.private,
      signal: ac.signal,
    })
      .then((res) => {
        const txt = res?.text || '';
        setFileText(txt);
        setAiBrief(instantBrief(selectedNode, txt));
      })
      .catch(() => {
        setFileText('');
        setAiBrief(instantBrief(selectedNode, ''));
      });
    return () => ac.abort();
  }, [selectedNode, owner, name, branch.commitSha, repo.private, tree]);

  useEffect(() => {
    if (chatScrollRef.current) chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
  }, [aiMessages, aiBusy]);

  const colorOf = useCallback((d) => {
    if (colorBy === 'folder') return folderColors.get(d.folder) || '#c79bff';
    if (colorBy === 'size') {
      if (d.fanIn >= 4) return '#ff7a8a';
      if (d.fanIn >= 2) return '#ffb347';
      if (d.fanIn === 1) return '#7fb4ff';
      return '#7c8cff';
    }
    return LANG_COLORS[langOf(d.path)] || LANG_COLORS.Other;
  }, [colorBy, folderColors]);

  const flyToNode = useCallback((id, scale = 1.42) => {
    const svgEl = svgRef.current;
    const zoom = zoomRef.current;
    if (!svgEl || !zoom) return;
    const target = simNodesRef.current.find((n) => n.id === id);
    if (!target || target.x == null || target.y == null) return;
    const { width, height } = svgEl.getBoundingClientRect();
    const tx = width / 2 - target.x * scale;
    const ty = height / 2 - target.y * scale + (tour ? 52 : 0);
    d3.select(svgEl)
      .transition()
      .duration(650)
      .ease(d3.easeCubicOut)
      .call(zoom.transform, d3.zoomIdentity.translate(tx, ty).scale(scale));
  }, [tour]);

  const fitNodes = useCallback((ids) => {
    const svgEl = svgRef.current;
    const zoom = zoomRef.current;
    const pts = simNodesRef.current.filter((n) => ids.includes(n.id) && n.x != null);
    if (!svgEl || !zoom || !pts.length) return;
    const { width, height } = svgEl.getBoundingClientRect();
    const xs = pts.map((n) => n.x), ys = pts.map((n) => n.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const bw = Math.max(1, maxX - minX + 220), bh = Math.max(1, maxY - minY + 260);
    const scale = Math.min(1.3, Math.max(0.5, Math.min(width / bw, (height - 200) / bh)));
    const tx = width / 2 - ((minX + maxX) / 2) * scale;
    const ty = height / 2 + 70 - ((minY + maxY) / 2) * scale;
    d3.select(svgEl).transition().duration(700).ease(d3.easeCubicOut).call(zoom.transform, d3.zoomIdentity.translate(tx, ty).scale(scale));
  }, []);

  const focusOrOpenPath = useCallback((p) => {
    const existsOnGraph = visible.nodes.some((n) => n.id === p);
    if (existsOnGraph) {
      setSelectedId(p);
      flyToNode(p, 1.42);
    } else {
      onOpenFile(p);
    }
  }, [visible.nodes, flyToNode, onOpenFile]);

  const fitView = useCallback(() => {
    const svgEl = svgRef.current;
    const zoom = zoomRef.current;
    const nodes = simNodesRef.current;
    if (!svgEl || !zoom || !nodes.length) return;
    const { width, height } = svgEl.getBoundingClientRect();
    const xs = nodes.map((n) => n.x || 0);
    const ys = nodes.map((n) => n.y || 0);
    const rawMinX = Math.min(...xs);
    const rawMaxX = Math.max(...xs);
    const rawMinY = Math.min(...ys);
    const rawMaxY = Math.max(...ys);
    const pad = 420;
    zoom.translateExtent([
      [rawMinX - pad, rawMinY - pad],
      [rawMaxX + pad, rawMaxY + pad],
    ]);
    const minX = rawMinX - 55;
    const maxX = rawMaxX + 55;
    const minY = rawMinY - 55;
    const maxY = rawMaxY + 55;
    const scale = Math.min(1.4, Math.max(0.45, 0.82 * Math.min(width / Math.max(1, maxX - minX), height / Math.max(1, maxY - minY))));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    d3.select(svgEl)
      .transition()
      .duration(500)
      .ease(d3.easeCubicOut)
      .call(zoom.transform, d3.zoomIdentity.translate(width / 2 - cx * scale, height / 2 - cy * scale).scale(scale));
  }, []);

  const zoomBy = useCallback((factor) => {
    if (!svgRef.current || !zoomRef.current) return;
    d3.select(svgRef.current).transition().duration(250).call(zoomRef.current.scaleBy, factor);
  }, []);

  const shakeGraph = useCallback(() => {
    const sim = simRef.current;
    if (!sim) return;
    setPaused(false);
    sim.alpha(0.75).restart();
  }, []);

  const resetControls = useCallback(() => {
    setColorBy('language');
    setShowLabels(true);
    setLiveMotion(true);
    setHideTests(true);
    setHideConfig(false);
    setGraveyard(false);
    setFilterText('');
    setSpread(60);
    setLinkLen(90);
    setPaused(false);
    setSelectedId(null);
    setTimeout(fitView, 80);
  }, [fitView]);

  async function askFlow(qText) {
    const q = qText.trim();
    if (!q || flowBusy || !graph) return;
    setFlowErr('');
    setFlowBusy(true);
    try {
      const offline = localFlow(q, graph.nodes);
      if (!offline) { setFlowErr('No files match that. Try other words, like “login”, “settings” or “payments”.'); return; }
      let result = offline;
      if (aiOn && !demo) {
        try {
          // send the likely files with the lines that matched, so the model answers from real code
          const { all, ranked } = rankFiles(q, graph.nodes);
          const top = ranked.slice(0, 8);
          const picked = new Set(top.map((r) => r.node.path));
          const candidates = await Promise.all(top.map(async ({ node }) => {
            const tn = tree.nodes.get(node.path);
            const res = await getFileText(owner, name, branch.commitSha, node.path, { size: tn?.size, isPrivate: repo.private }).catch(() => null);
            const snippets = (res?.text || '').split('\n').filter((l) => all.some((t) => l.toLowerCase().includes(t))).slice(0, 3).map((l) => l.trim().slice(0, 140));
            return { path: node.path, snippets, imports: node.imports.filter((x) => picked.has(x)) };
          }));
          const ai = await askRepoFlow({ owner, name, commitSha: branch.commitSha, question: q, candidates });
          if (ai?.stops?.length) result = { kind: 'flow', question: q, intro: ai.intro || offline.intro, stops: ai.stops };
        } catch (e) {
          setFlowErr(`${friendly(e)} Showing a keyword trace instead.`);
        }
      }
      flowMoved.current = false;
      setFlowIdx(0);
      setSelectedId(null);
      setFlow(result);
      setFlowQ('');
    } finally {
      setFlowBusy(false);
    }
  }

  async function sendNodeQuestion(qText) {
    const q = qText.trim();
    if (!q || aiBusy || !selectedNode || !(demo || user)) return;
    setAiErr(null);
    setSideTab('chat');
    setAiMessages((m) => [...m, { role: 'user', text: q }]);
    setAiInput('');
    setAiBusy(true);
    try {
      const res = demo
        ? await demoAskAboutFile({ path: selectedNode.path, content: fileText, question: q, repoPaths })
        : await askAboutFile({
            owner,
            name,
            commitSha: branch.commitSha,
            path: selectedNode.path,
            content: fileText,
            question: q,
            repoPaths,
            history: aiMessages,
          });
      setAiMessages((m) => [...m, { role: 'assistant', text: res.answer }]);
    } catch (e) {
      setAiErr(e);
    } finally {
      setAiBusy(false);
    }
  }

  // Build D3 simulation
  useEffect(() => {
    if (status !== 'ready' || !svgRef.current || !visible.nodes.length) return;
    const svgEl = svgRef.current;
    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const { width, height } = svgEl.getBoundingClientRect();
    const nodes = visible.nodes.map((n) => ({ ...n }));
    const edges = visible.edges.map((e) => ({ source: e.source, target: e.target }));
    simNodesRef.current = nodes;

    const uniqFolders = [...new Set(nodes.map((n) => n.folder))];
    const clusterPos = new Map();
    uniqFolders.forEach((f, i) => {
      const a = (i / Math.max(1, uniqFolders.length)) * Math.PI * 2;
      const r = uniqFolders.length > 1 ? 150 : 0;
      clusterPos.set(f, { x: Math.cos(a) * r, y: Math.sin(a) * r });
    });

    const defs = svg.append('defs');
    const glow = defs.append('filter').attr('id', 'starGlow').attr('x', '-70%').attr('y', '-70%').attr('width', '240%').attr('height', '240%');
    glow.append('feGaussianBlur').attr('stdDeviation', '4').attr('result', 'blur');
    const merge = glow.append('feMerge');
    merge.append('feMergeNode').attr('in', 'blur');
    merge.append('feMergeNode').attr('in', 'SourceGraphic');

    defs.append('marker')
      .attr('id', 'sg-arrow')
      .attr('viewBox', '0 -4 8 8')
      .attr('refX', 15)
      .attr('refY', 0)
      .attr('markerWidth', 5)
      .attr('markerHeight', 5)
      .attr('orient', 'auto')
      .append('path')
      .attr('d', 'M0,-4L8,0L0,4Z')
      .attr('fill', '#7fb4ff')
      .attr('fill-opacity', 0.55);

    const g = svg.append('g').attr('class', 'sg-world');
    const zoom = d3.zoom()
      .scaleExtent([0.4, 3.2])
      .on('zoom', (event) => g.attr('transform', event.transform));
    zoomRef.current = zoom;
    svg.call(zoom);
    svg.on('dblclick.zoom', null); // replace default zoom-in dblclick with fitView
    svg.on('dblclick', (e) => {
      if (e.target === svgEl) fitView();
    });
    svg.on('click', (e) => {
      if (e.target === svgEl) {
        setSelectedId(null);
        setSettingsOpen(false);
      }
    });

    const link = g.append('g')
      .attr('class', 'sg-links')
      .selectAll('line')
      .data(edges)
      .join('line')
      .attr('class', 'sg-link')
      .attr('marker-end', 'url(#sg-arrow)');

    const nodeG = g.append('g')
      .attr('class', 'sg-nodes')
      .selectAll('g')
      .data(nodes, (d) => d.id)
      .join('g')
      .attr('class', 'sg-node')
      .style('cursor', 'pointer');

    nodeG.append('circle').attr('class', 'sg-halo').attr('r', (d) => nodeRadius(d) + 7).attr('fill', 'none');
    nodeG.append('circle').attr('class', 'sg-ring').attr('r', (d) => nodeRadius(d) + 12).attr('fill', 'none');
    nodeG.append('circle')
      .attr('class', 'sg-dot')
      .attr('r', (d) => nodeRadius(d))
      .attr('fill', (d) => colorOf(d))
      .attr('filter', (d) => (d.fanIn >= 2 || d.isEntry ? 'url(#starGlow)' : null));

    nodeG.append('text')
      .attr('class', 'sg-label')
      .attr('dy', (d) => nodeRadius(d) + 22)
      .attr('text-anchor', 'middle')
      .text((d) => d.name);

    const sim = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(edges).id((d) => d.id).distance(linkLen).strength(0.5))
      .force('charge', d3.forceManyBody().strength(-spread * 4))
      .force('collide', d3.forceCollide().radius((d) => nodeRadius(d) + 16))
      .force('x', d3.forceX((d) => clusterPos.get(d.folder)?.x || 0).strength(0.07))
      .force('y', d3.forceY((d) => clusterPos.get(d.folder)?.y || 0).strength(0.07))
      .force('center', d3.forceCenter(0, 0));
    simRef.current = sim;

    sim.stop();
    for (let i = 0; i < 120; i += 1) sim.tick();

    const updatePositions = () => {
      link
        .attr('x1', (d) => d.source.x)
        .attr('y1', (d) => d.source.y)
        .attr('x2', (d) => d.target.x)
        .attr('y2', (d) => d.target.y);
      nodeG.attr('transform', (d) => `translate(${d.x},${d.y})`);
      flowDrawRef.current?.();
    };
    updatePositions();

    const drag = d3.drag()
      .on('start', (event, d) => {
        if (!event.active && !paused) sim.alphaTarget(0.25).restart();
        d.fx = d.x; d.fy = d.y;
      })
      .on('drag', (event, d) => {
        d.fx = event.x; d.fy = event.y;
        if (paused) { d.x = event.x; d.y = event.y; updatePositions(); }
      })
      .on('end', (event, d) => {
        if (!event.active) sim.alphaTarget(0);
        d.fx = null; d.fy = null;
      });
    nodeG.call(drag);

    nodeG
      .on('click', (event, d) => {
        event.stopPropagation();
        setSettingsOpen(false);
        setSelectedId(d.id);
        flyToNode(d.id, 1.38);
      })
      .on('mouseenter', (_, d) => setHovered(d))
      .on('mouseleave', () => setHovered(null));

    sim.on('tick', updatePositions);

    const xs = nodes.map((n) => n.x || 0);
    const ys = nodes.map((n) => n.y || 0);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);

    // Clamp panning so the user can never scroll off into endless empty space
    const pad = 420;
    zoom.translateExtent([
      [minX - pad, minY - pad],
      [maxX + pad, maxY + pad],
    ]);

    const bw = Math.max(1, maxX - minX + 120);
    const bh = Math.max(1, maxY - minY + 120);
    const scale = Math.min(1.25, Math.max(0.45, 0.8 * Math.min(width / bw, height / bh)));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    svg.call(zoom.transform, d3.zoomIdentity.translate(width / 2 - cx * scale, height / 2 - cy * scale).scale(scale));

    return () => sim.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, visible]);

  // Physics updates
  useEffect(() => {
    const sim = simRef.current;
    if (!sim || status !== 'ready') return;
    sim.force('charge')?.strength(-spread * 4);
    sim.force('link')?.distance(linkLen);
    if (paused) sim.stop();
    else if (liveMotion) sim.alpha(0.3).restart();
  }, [spread, linkLen, paused, liveMotion, status]);

  // Ordered path for an "Ask the repo" flow: numbered badges + arrows from stop to stop
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || status !== 'ready') return undefined;
    const svg = d3.select(svgEl);
    const world = svg.select('g.sg-world');
    world.select('g.sg-flow').remove();
    flowDrawRef.current = null;
    if (!flow?.stops?.length) return undefined;
    const byId = new Map(simNodesRef.current.map((n) => [n.id, n]));
    const stops = flow.stops.map((st) => byId.get(st.path)).filter(Boolean);
    if (!svg.select('#sg-flow-arrow').node()) {
      svg.select('defs').append('marker').attr('id', 'sg-flow-arrow').attr('viewBox', '0 -5 10 10').attr('refX', 9).attr('refY', 0)
        .attr('markerWidth', 7).attr('markerHeight', 7).attr('orient', 'auto').append('path').attr('d', 'M0,-5L10,0L0,5Z').attr('fill', '#c79bff');
    }
    const fg = world.append('g').attr('class', 'sg-flow');
    const segs = stops.slice(1).map((n, i) => ({ a: stops[i], b: n }));
    const paths = fg.selectAll('path').data(segs).join('path').attr('class', 'sg-flow-link').attr('marker-end', 'url(#sg-flow-arrow)');
    const badges = fg.selectAll('g').data(stops).join('g').attr('class', 'sg-flow-badge');
    badges.append('circle').attr('r', 11);
    badges.append('text').attr('dy', '0.35em').attr('text-anchor', 'middle').text((_, i) => i + 1);
    const draw = () => {
      paths.attr('d', (d) => {
        const dx = d.b.x - d.a.x, dy = d.b.y - d.a.y, len = Math.hypot(dx, dy) || 1;
        const ux = dx / len, uy = dy / len;
        const ra = nodeRadius(d.a) + 6, rb = nodeRadius(d.b) + 14;
        const x1 = d.a.x + ux * ra, y1 = d.a.y + uy * ra, x2 = d.b.x - ux * rb, y2 = d.b.y - uy * rb;
        const cx = (x1 + x2) / 2 - uy * len * 0.16, cy = (y1 + y2) / 2 + ux * len * 0.16;
        return `M${x1},${y1} Q${cx},${cy} ${x2},${y2}`;
      });
      badges.attr('transform', (d) => `translate(${d.x + nodeRadius(d) + 4},${d.y - nodeRadius(d) - 4})`);
    };
    draw();
    flowDrawRef.current = draw;
    return () => { fg.remove(); flowDrawRef.current = null; };
  }, [flow, status, visible]);

  // Visual style updates
  useEffect(() => {
    if (!svgRef.current || status !== 'ready') return;
    const svg = d3.select(svgRef.current);
    const q = filterText.trim().toLowerCase();

    const focusNode = focusId ? visible.nodes.find((n) => n.id === focusId) : null;
    const neighborSet = new Set();
    if (focusNode) {
      neighborSet.add(focusNode.id);
      focusNode.imports.forEach((p) => neighborSet.add(p));
      focusNode.importedBy.forEach((p) => neighborSet.add(p));
    }

    const flowSet = flow?.stops?.length ? new Set(flow.stops.map((st) => st.path)) : null;
    svg.selectAll('.sg-dot').attr('fill', (d) => colorOf(d));
    svg.selectAll('.sg-label').style('display', showLabels ? null : 'none');

    svg.selectAll('.sg-node')
      .classed('is-focus', (d) => d.id === focusId)
      .classed('is-dead', (d) => graveyard && d.isDead)
      .classed('is-dim', (d) => {
        if (flowSet) return !flowSet.has(d.id);
        if (q) return !d.path.toLowerCase().includes(q);
        if (graveyard) return !d.isDead;
        if (focusNode) return !neighborSet.has(d.id);
        return false;
      });

    svg.selectAll('.sg-link')
      .classed('is-hot', (d) => {
        if (!focusNode) return false;
        const s = typeof d.source === 'object' ? d.source.id : d.source;
        const t = typeof d.target === 'object' ? d.target.id : d.target;
        return s === focusNode.id || t === focusNode.id;
      })
      .classed('is-dim', (d) => {
        if (flowSet || graveyard || q) return true;
        if (!focusNode) return false;
        const s = typeof d.source === 'object' ? d.source.id : d.source;
        const t = typeof d.target === 'object' ? d.target.id : d.target;
        return s !== focusNode.id && t !== focusNode.id;
      });
  }, [colorOf, showLabels, focusId, graveyard, filterText, visible, status, flow]);

  // Fly camera when tour stop changes (a flow first shows all its stops together, then steps through them)
  useEffect(() => {
    if (status !== 'ready' || !activeTourStop?.path) return undefined;
    setSelectedId(activeTourStop.path);
    const t = setTimeout(() => {
      if (flow && !flowMoved.current) fitNodes(flow.stops.map((st) => st.path));
      else flyToNode(activeTourStop.path, flow ? 1.05 : 1.48);
    }, 90);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, activeTourStop?.path, flyToNode, flow, flowIdx]);

  if (status === 'loading') {
    const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
    return (
      <div className="sg-loading">
        <Spinner label={`Mapping dependencies… ${progress.done}/${progress.total || '?'} files`} />
        <div className="sg-prog"><i style={{ width: `${pct}%` }} /></div>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="viewer-pad">
        <EmptyState title="Couldn't build the graph" tone="err">
          {error?.message || 'Something went wrong while parsing imports.'}
        </EmptyState>
      </div>
    );
  }

  if (!graph?.nodes.length) {
    return (
      <div className="viewer-pad">
        <EmptyState title="No source files to graph" note="try a JS, TS, CSS, or Python repo">
          We couldn't find supported code files in this branch to map imports.
        </EmptyState>
      </div>
    );
  }

  const canAsk = Boolean(demo || user);

  return (
    <section className="sg-layout" aria-label="Repository dependency graph">
      {/* Main Cosmic Canvas */}
      <div className="sg-stage">
        <div className="sg-aurora" aria-hidden="true" />
        <svg ref={svgRef} className="sg-svg" />

        {/* Top-left node/link counter pill */}
        <div className="sg-pill mono">
          <i className="sg-live-dot" />
          <span>{visible.nodes.length} nodes · {visible.edges.length} links</span>
          {hovered && <span className="sg-pill-sep">· {hovered.path}</span>}
        </div>

        {/* AI summary strip: the clicked file's summary (hot files are already loaded, niche ones load on click) */}
        {!tour && aiOn && !selectedNode && (
          <div className="sg-brief-bar sg-brief-hint mono">
            ✦ Click a star to see what it does
          </div>
        )}
        {!tour && selectedNode && (() => {
          const b = briefs[selectedNode.path];
          const quick = aiBrief || instantBrief(selectedNode, '');
          return (
            <div className="sg-brief-bar" key={selectedNode.id} role="status" aria-live="polite">
              <div className="sg-brief-meta mono">
                <i style={{ background: colorOf(selectedNode) }} />
                <b>{selectedNode.name}</b>
              </div>
              {aiOn && (!b || b.status === 'loading')
                ? <div className="sg-brief-skel" aria-hidden="true"><i /><i /></div>
                : <RichInline text={b?.status === 'ready' ? b.text.split(/\n{2,}/)[0] : quick} onPickPath={focusOrOpenPath} />}
              {!aiOn && (
                <Link className="sg-brief-link mono" to={`/login?next=${encodeURIComponent(`/repo/${owner}/${name}?view=graph`)}`}>Sign in for AI summaries →</Link>
              )}
            </div>
          );
        })()}

        {/* Top-right floating actions: Guided Tour + ⚙ Settings icon button */}
        <div className="sg-top-right">
          {canUseAI && !tour && (
            <button className="btn sm ai-btn sg-pill-btn" onClick={onStartTour} disabled={tourLoading}>
              {tourLoading ? 'Building tour…' : '▸ Guided Tour'}
            </button>
          )}
          <button
            className={`sg-gear-btn ${settingsOpen ? 'act' : ''}`}
            onClick={() => setSettingsOpen((o) => !o)}
            aria-expanded={settingsOpen}
            aria-label="Graph settings"
            title="Graph display & physics settings"
          >
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>

        {/* Floating Settings Popover (opens from ⚙ icon) */}
        {settingsOpen && (
          <aside className="sg-settings-pop" aria-label="Graph settings">
            <div className="sg-ctrl-head mono">
              <span><i className="sg-live-dot" /> GRAPH SETTINGS</span>
              <button className="btn sm" onClick={() => setSettingsOpen(false)} aria-label="Close settings">✕</button>
            </div>
            <div className="sg-ctrl-scroll">
              <div className="sg-ctrl-sec">
                <span className="mono sg-kicker">COLOR BY</span>
                <div className="sg-seg3">
                  {['language', 'folder', 'size'].map((m) => (
                    <button key={m} className={colorBy === m ? 'act' : ''} onClick={() => setColorBy(m)}>
                      {m[0].toUpperCase() + m.slice(1)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="sg-ctrl-sec">
                <span className="mono sg-kicker">SHOW</span>
                <label className="sg-toggle">
                  <input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} />
                  <span className="sg-switch" />
                  <span><b>Labels</b></span>
                </label>
                <label className="sg-toggle">
                  <input type="checkbox" checked={liveMotion} onChange={(e) => setLiveMotion(e.target.checked)} />
                  <span className="sg-switch" />
                  <span><b>Live motion</b><small className="mono muted">gentle drift</small></span>
                </label>
              </div>

              <div className="sg-ctrl-sec">
                <span className="mono sg-kicker">FILTER</span>
                <label className="sg-toggle">
                  <input type="checkbox" checked={hideTests} onChange={(e) => setHideTests(e.target.checked)} />
                  <span className="sg-switch" />
                  <span><b>Hide tests</b><small className="mono muted">tests/, *.test.*</small></span>
                </label>
                <label className="sg-toggle">
                  <input type="checkbox" checked={hideConfig} onChange={(e) => setHideConfig(e.target.checked)} />
                  <span className="sg-switch" />
                  <span><b>Hide config</b><small className="mono muted">dotfiles, configs</small></span>
                </label>
                <label className="sg-toggle">
                  <input type="checkbox" checked={graveyard} onChange={(e) => setGraveyard(e.target.checked)} />
                  <span className="sg-switch" />
                  <span><b>Graveyard</b><small className="mono muted">{graph.deadCount} unimported files</small></span>
                </label>
                <div className="sg-lang-tags mono">
                  {langCounts.map(([l, c]) => (
                    <span key={l} className="sg-lang-tag">
                      <i style={{ background: LANG_COLORS[l] || LANG_COLORS.Other }} />
                      {l} <b>{c}</b>
                    </span>
                  ))}
                </div>
              </div>

              <div className="sg-ctrl-sec">
                <span className="mono sg-kicker">HIGHLIGHT</span>
                <input
                  type="search"
                  className="field mono sg-find"
                  placeholder="Type to find nodes…"
                  value={filterText}
                  onChange={(e) => setFilterText(e.target.value)}
                />
              </div>

              <div className="sg-ctrl-sec">
                <span className="mono sg-kicker">PHYSICS</span>
                <label className="sg-slider">
                  <div className="sg-slider-row mono"><span>Spread</span><span>{spread}</span></div>
                  <input type="range" min={20} max={120} value={spread} onChange={(e) => setSpread(+e.target.value)} />
                </label>
                <label className="sg-slider">
                  <div className="sg-slider-row mono"><span>Link length</span><span>{linkLen}</span></div>
                  <input type="range" min={40} max={180} value={linkLen} onChange={(e) => setLinkLen(+e.target.value)} />
                </label>
                <div className="sg-phys-acts mono">
                  <button className="btn sm" onClick={() => setPaused((p) => !p)}>{paused ? '▶ Play' : '⏸ Pause'}</button>
                  <button className="btn sm" onClick={shakeGraph}>Shake</button>
                  <button className="btn sm" onClick={fitView}>Fit</button>
                  <button className="btn sm" onClick={resetControls}>Reset</button>
                </div>
              </div>
            </div>
          </aside>
        )}

        {/* Floating Guided Tour card RIGHT ON TOP OF THE GRAPH */}
        {tour && activeTourStop && (
          <aside className="sg-tour" aria-label="Guided tour overlay">
            <div className="tour-top">
              <div className="tour-meta">
                <span className="tour-badge mono">{tour.kind === 'flow' ? 'FLOW' : 'TOUR'} · {tourIndex + 1} / {tour.stops.length}</span>
                {activeTourStop.role && <span className="tour-role mono">{activeTourStop.role}</span>}
                <strong className="tour-title">{activeTourStop.title}</strong>
                <code className="tour-path">{activeTourStop.path}</code>
              </div>
              <button className="btn sm tour-x" onClick={onTourClose} aria-label="Exit tour" title="Exit tour">✕</button>
            </div>
            {tour.kind === 'flow' && tourIndex === 0 && <p className="tour-q"><span className="mono">“{tour.question}”</span> {tour.intro}</p>}
            <p className="tour-desc">{activeTourStop.explanation}</p>
            <div className="sg-tour-foot">
              <div className="tour-dots" role="tablist" aria-label="Tour stops">
                {tour.stops.map((s, i) => (
                  <button
                    key={s.path}
                    role="tab"
                    aria-selected={i === tourIndex}
                    className={`tour-dot ${i === tourIndex ? 'act' : i < tourIndex ? 'done' : ''}`}
                    onClick={() => onTourJump(i)}
                    title={`${i + 1}. ${s.title} (${s.path})`}
                  >
                    <span className="sr-only">{s.title}</span>
                  </button>
                ))}
              </div>
              <div className="tour-controls">
                <button className="btn sm" onClick={() => onOpenFile(activeTourStop.path)}>Open code</button>
                <button className="btn sm" onClick={() => onTourJump(tourIndex - 1)} disabled={tourIndex === 0}>← Prev</button>
                {tourIndex < tour.stops.length - 1 ? (
                  <button className="btn sm main" onClick={() => onTourJump(tourIndex + 1)}>Next →</button>
                ) : (
                  <button className="btn sm main" onClick={onTourClose}>Finish ✓</button>
                )}
              </div>
            </div>
          </aside>
        )}

        {/* Ask the repo: type a question, get the files in order */}
        {!tour && (
          <form className="sg-ask-repo" onSubmit={(e) => { e.preventDefault(); askFlow(flowQ); }}>
            {!flowBusy && !flowQ && (
              <div className="sg-ask-ex">
                {['How is login handled?', 'Where does the data come from?', 'What shows up on the home page?'].map((q) => (
                  <button key={q} type="button" onClick={() => askFlow(q)}>{q}</button>
                ))}
              </div>
            )}
            <div className="sg-ask-box">
              <span className="mono" aria-hidden="true">✦</span>
              <input
                type="text"
                value={flowQ}
                onChange={(e) => { setFlowQ(e.target.value); if (flowErr) setFlowErr(''); }}
                placeholder="Ask the repo: where do passwords go, and which pages show them?"
                aria-label="Ask the repo a question"
                disabled={flowBusy}
                maxLength={300}
              />
              <button className="btn main sm" type="submit" disabled={flowBusy || !flowQ.trim()}>{flowBusy ? 'Tracing…' : 'Trace it'}</button>
            </div>
            {flowErr && <p className="sg-ask-err">{flowErr}</p>}
          </form>
        )}

        {/* Bottom-left legend pill */}
        <div className="sg-legend-pill mono">
          {colorBy === 'language'
            ? langCounts.slice(0, 6).map(([l]) => (
                <span key={l}><i style={{ background: LANG_COLORS[l] || LANG_COLORS.Other }} />{l}</span>
              ))
            : colorBy === 'folder'
              ? graph.folders.slice(0, 6).map((f) => (
                  <span key={f}><i style={{ background: folderColors.get(f) }} />{f}</span>
                ))
              : (
                <>
                  <span><i style={{ background: '#ff7a8a' }} />4+ imports</span>
                  <span><i style={{ background: '#ffb347' }} />2-3</span>
                  <span><i style={{ background: '#7fb4ff' }} />1</span>
                  <span><i style={{ background: '#7c8cff' }} />0</span>
                </>
              )}
        </div>

        {/* Bottom-right zoom controls (+ - Fit) */}
        <div className="sg-zoom-bar mono">
          <button onClick={() => zoomBy(1.3)} aria-label="Zoom in" title="Zoom in">+</button>
          <button onClick={() => zoomBy(0.76)} aria-label="Zoom out" title="Zoom out">−</button>
          <button onClick={fitView} title="Fit graph">Fit</button>
        </div>
      </div>

      {/* Right-side Node Intelligence + Instant AI Brief + Ask AI Panel */}
      <aside className="sg-intel" aria-label="Node AI inspector">
        <div className="sg-ctrl-head mono">
          <span><i className="sg-live-dot" /> ✦ FILE AI {demo ? '· DEMO' : ''}</span>
          {selectedNode && (
            <button className="btn sm" onClick={() => setSelectedId(null)} aria-label="Clear selection">✕</button>
          )}
        </div>

        {!selectedNode ? (
          <div className="sg-intel-empty">
            <p className="sg-intel-lead">Click any star on the graph to see what its job is, trace its connections, and ask AI about it.</p>
            {canUseAI && (
              <button className="btn main sg-tour-btn" onClick={onStartTour} disabled={tourLoading}>
                {tourLoading ? 'Building guided tour…' : '▸ Start Guided Tour'}
              </button>
            )}
            {topHubs.length > 0 && (
              <div className="sg-hubs">
                <span className="mono sg-kicker">MOST IMPORTANT STARS</span>
                <ul className="sg-hub-list">
                  {topHubs.map((h) => (
                    <li key={h.id}>
                      <button onClick={() => { setSelectedId(h.id); flyToNode(h.id, 1.42); }}>
                        <span className="sg-hub-name mono">
                          <i style={{ background: colorOf(h) }} />
                          {h.name}
                        </span>
                        <span className="mono muted">{h.fanIn} in · {h.fanOut} out</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <div className="sg-intel-body">
            <div className="sg-id">
              <span className="sg-ext mono" style={{ '--c': colorOf(selectedNode) }}>{(selectedNode.name.includes('.') ? selectedNode.name.split('.').pop() : 'file').slice(0, 4)}</span>
              <div className="sg-id-text">
                <h3 className="mono" title={selectedNode.path}>{selectedNode.name}</h3>
                <p className="mono" title={selectedNode.path}>{selectedNode.path.includes('/') ? selectedNode.path.slice(0, selectedNode.path.lastIndexOf('/') + 1) : 'repo root'}</p>
              </div>
            </div>

            <div className="sg-tags mono">
              <span>{selectedNode.folder}</span>
              {selectedNode.isEntry && <span className="t-entry">entry</span>}
              {!selectedNode.isEntry && selectedNode.fanIn >= 3 && <span className="t-hub">hub</span>}
              {selectedNode.isDead && <span className="t-dead">possibly dead</span>}
              {selectedNode.isTest && <span>test</span>}
              {selectedNode.isConfig && <span>config</span>}
            </div>

            <div className="sg-stats">
              <div><b>{num(selectedNode.lines)}</b><span className="mono">lines</span></div>
              <div><b>{selectedNode.fanIn}</b><span className="mono">used by</span></div>
              <div><b>{selectedNode.fanOut}</b><span className="mono">imports</span></div>
            </div>

            <button className="btn main sg-open-btn" onClick={() => onOpenFile(selectedNode.path)}>Open code →</button>

            <div className="sg-tabs" role="tablist" aria-label="File details">
              <button role="tab" aria-selected={sideTab === 'links'} className={sideTab === 'links' ? 'on' : ''} onClick={() => setSideTab('links')}>
                Connections <em className="mono">{selectedNode.fanIn + selectedNode.fanOut}</em>
              </button>
              <button role="tab" aria-selected={sideTab === 'chat'} className={sideTab === 'chat' ? 'on' : ''} onClick={() => setSideTab('chat')}>
                ✦ Ask AI {aiMessages.length > 0 && <em className="mono">{Math.ceil(aiMessages.length / 2)}</em>}
              </button>
            </div>

            <div className="sg-pane" ref={chatScrollRef}>
              {sideTab === 'links' && (
                <>
                  {[['Used by', selectedNode.importedBy], ['Imports', selectedNode.imports]].map(([label, list]) => (
                    <div key={label} className="sg-group">
                      <span className="mono sg-kicker">{label} · {list.length}</span>
                      {list.length === 0 ? (
                        <p className="sg-none">{label === 'Used by' ? (selectedNode.isDead ? 'Nothing imports this file. It may be dead code.' : 'Nothing imports this file directly.') : 'This file imports nothing from the repo.'}</p>
                      ) : (
                        <ul className="sg-rows">
                          {list.map((p) => {
                            const i = p.lastIndexOf('/');
                            return (
                              <li key={p}>
                                <button onClick={() => focusOrOpenPath(p)} title={p}>
                                  <span className="mono"><i>{i >= 0 ? p.slice(0, i + 1).replace(/^src\//, '') : ''}</i>{p.slice(i + 1)}</span>
                                  <span aria-hidden="true">↗</span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  ))}
                </>
              )}

              {sideTab === 'chat' && (
                <>
                  {aiMessages.length === 0 && !aiBusy && <p className="sg-none">Ask anything about {selectedNode.name}. Pick a question below or type your own.</p>}
                  {aiMessages.map((m, i) => (
                    <div key={i} className={`ask-msg ${m.role}`}>
                      <span className="mono ask-who">{m.role === 'user' ? 'You' : 'RepoScope AI'}</span>
                      {m.role === 'assistant'
                        ? <RichInline text={m.text} onPickPath={focusOrOpenPath} />
                        : <p>{m.text}</p>}
                    </div>
                  ))}
                  {aiBusy && (
                    <div className="ask-msg assistant">
                      <Spinner label={`Thinking about ${selectedNode.name}…`} />
                    </div>
                  )}
                  {aiErr && <p className="flag r">{friendly(aiErr)}</p>}
                </>
              )}
            </div>

            {canAsk ? (
              <div className="sg-ask-foot">
                {aiMessages.length === 0 && (
                  <div className="sg-qchips">
                    {GRAPH_PROMPTS.map((q) => (
                      <button key={q} className="ask-chip" onClick={() => sendNodeQuestion(q)} disabled={aiBusy}>{q}</button>
                    ))}
                  </div>
                )}
                <form className="ask-form" onSubmit={(e) => { e.preventDefault(); sendNodeQuestion(aiInput); }}>
                  <input
                    type="text"
                    className="field mono"
                    placeholder={`Ask about ${selectedNode.name}…`}
                    value={aiInput}
                    onChange={(e) => setAiInput(e.target.value)}
                    disabled={aiBusy}
                    maxLength={500}
                  />
                  <button className="btn main sm" type="submit" disabled={aiBusy || !aiInput.trim()}>Send</button>
                </form>
              </div>
            ) : (
              <div className="sg-ask-foot">
                <Link className="btn sm main" to={`/login?next=${encodeURIComponent(`/repo/${owner}/${name}?view=graph`)}`}>Sign in to ask AI</Link>
              </div>
            )}
          </div>
        )}
      </aside>
    </section>
  );
}
