import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import * as d3 from 'd3';
import { analyzeRepoGraph } from '../../lib/analyzer';
import { getExt } from '../../lib/highlight';
import { ago, num } from '../../lib/format';
import { getFileText } from '../../services/github';
import { askAboutFile, askRepoFlow, demoAskAboutFile } from '../../services/ai';
import { localFlow, rankFiles } from '../../lib/flow';
import { friendly } from '../../services/errors';
import { useLiveAi } from '../../hooks/useLiveAi';
import { parseRef } from '../../lib/refs';
import { appendRepoChat, chatThread, clearRepoChat, useRepoChat } from '../../lib/repoChat';
import { useRepoHistory } from '../../hooks/useRepoHistory';
import { createHistoryLayer, placeGhosts } from '../../lib/historyLayer';
import HistoryBar from './HistoryBar';
import HistoryPanel from './HistoryPanel';
import { Spinner } from '../ui/Spinner';
import { AnswerTag, DemoNotice } from './AnswerTag';
import EmptyState from '../ui/EmptyState';

const LANG_COLORS = {
  React: '#38bdf8',
  TypeScript: '#60a5fa',
  JavaScript: '#fbbf24',
  Python: '#34d399',
  Java: '#f87171',
  Kotlin: '#a78bfa',
  'C#': '#818cf8',
  'C/C++': '#38bdf8',
  Go: '#22d3ee',
  Rust: '#f97316',
  Ruby: '#fb7185',
  PHP: '#a78bfa',
  Swift: '#fb923c',
  Dart: '#38bdf8',
  Shell: '#4ade80',
  SQL: '#c084fc',
  UI: '#fb7185',
  Styles: '#c084fc',
  HTML: '#fb7185',
  Config: '#2dd4bf',
  Test: '#fb923c',
  Other: '#94a3b8',
};
const FOLDER_PALETTE = ['#c084fc', '#38bdf8', '#34d399', '#fbbf24', '#fb7185', '#60a5fa', '#2dd4bf', '#fb923c'];

const GRAPH_PROMPTS = [
  'Walk me through how it works',
  'What does it depend on?',
  'Spot any bugs or edge cases',
];

const REPO_ASK_PROMPTS = [
  'How does the app start?',
  'Where is the main logic?',
  'How are files organized?',
];

function fileTypeOf(nodeOrPath) {
  const path = typeof nodeOrPath === 'string' ? nodeOrPath : nodeOrPath?.path || '';
  const isTest = typeof nodeOrPath === 'object' ? nodeOrPath?.isTest : false;
  const isConfig = typeof nodeOrPath === 'object' ? nodeOrPath?.isConfig : false;
  if (isTest) return 'Test';
  const base = (path.split('/').pop() || '').toLowerCase();
  const ext = getExt(path);
  if (isConfig || ['json', 'toml', 'yaml', 'yml', 'ini', 'cmake', 'mk', 'tf', 'tfvars', 'hcl', 'nix'].includes(ext)
    || /^(dockerfile|makefile|cmakelists\.txt|gemfile|rakefile|justfile|procfile)/.test(base)) return 'Config';
  if (['tsx', 'jsx', 'vue', 'svelte', 'astro'].includes(ext)) return 'React';
  if (['ts', 'mts', 'cts'].includes(ext)) return 'TypeScript';
  if (['js', 'mjs', 'cjs', 'coffee'].includes(ext)) return 'JavaScript';
  if (['py', 'pyw', 'pyi'].includes(ext)) return 'Python';
  if (['java', 'groovy', 'gradle', 'scala', 'sc', 'clj', 'cljs', 'cljc'].includes(ext)) return 'Java';
  if (['kt', 'kts'].includes(ext)) return 'Kotlin';
  if (['cs', 'fs', 'fsx', 'vb'].includes(ext)) return 'C#';
  if (['c', 'h', 'cc', 'cpp', 'cxx', 'hh', 'hpp', 'hxx', 'm', 'mm', 'ino', 'zig', 'nim', 'v', 'd'].includes(ext)) return 'C/C++';
  if (ext === 'go') return 'Go';
  if (ext === 'rs') return 'Rust';
  if (['rb', 'rake', 'erb'].includes(ext)) return 'Ruby';
  if (['php', 'phtml'].includes(ext)) return 'PHP';
  if (ext === 'swift') return 'Swift';
  if (ext === 'dart') return 'Dart';
  if (['sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd', 'awk'].includes(ext)) return 'Shell';
  if (['sql', 'prisma', 'graphql', 'gql', 'proto'].includes(ext)) return 'SQL';
  if (['fxml', 'xaml', 'razor', 'cshtml', 'ejs', 'hbs', 'pug', 'twig'].includes(ext)) return 'UI';
  if (['css', 'scss', 'sass', 'less', 'styl'].includes(ext)) return 'Styles';
  if (['html', 'htm', 'xml'].includes(ext)) return 'HTML';
  return 'Other';
}

function extractSymbols(text, path) {
  if (!text) return [];
  const ext = getExt(path);
  const found = [];
  if (['py', 'pyw', 'pyi'].includes(ext)) {
    for (const m of text.matchAll(/^(?:async\s+def|def|class)\s+([A-Za-z][A-Za-z0-9_]*)/gm)) {
      if (!m[1].startsWith('_')) found.push(m[1]);
    }
  } else if (['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte', 'astro'].includes(ext)) {
    for (const m of text.matchAll(/export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|class|type|interface)\s+([A-Za-z0-9_]+)/g)) {
      found.push(m[1]);
    }
  } else if (['java', 'kt', 'kts', 'scala', 'groovy', 'cs'].includes(ext)) {
    for (const m of text.matchAll(/(?:public|protected|open|internal|data|sealed|abstract)?\s*(?:class|interface|enum|record|object|struct|trait)\s+([A-Z][A-Za-z0-9_]*)/g)) {
      found.push(m[1]);
    }
    for (const m of text.matchAll(/^\s*(?:public|protected)\s+(?:static\s+)?(?:synchronized\s+)?(?:async\s+)?[\w<>[\],\s]+\s+([a-z][A-Za-z0-9_]*)\s*\(/gm)) {
      if (!['if', 'for', 'while', 'switch', 'catch', 'return'].includes(m[1])) found.push(m[1]);
    }
  } else if (ext === 'go') {
    for (const m of text.matchAll(/^(?:func\s+(?:\([^)]+\)\s+)?|type\s+)([A-Z][A-Za-z0-9_]*)/gm)) {
      found.push(m[1]);
    }
  } else if (ext === 'rs') {
    for (const m of text.matchAll(/^\s*pub\s+(?:async\s+)?(?:fn|struct|enum|trait|mod)\s+([A-Za-z0-9_]+)/gm)) {
      found.push(m[1]);
    }
  } else if (['c', 'h', 'cc', 'cpp', 'cxx', 'hh', 'hpp', 'hxx', 'm', 'mm'].includes(ext)) {
    for (const m of text.matchAll(/^\s*(?:class|struct|enum|namespace)\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
      found.push(m[1]);
    }
  } else if (['rb', 'rake'].includes(ext)) {
    for (const m of text.matchAll(/^\s*(?:class|module|def)\s+([A-Za-z_][A-Za-z0-9_!?]*)/gm)) {
      found.push(m[1]);
    }
  } else if (['php', 'phtml'].includes(ext)) {
    for (const m of text.matchAll(/(?:class|interface|trait|enum|function)\s+([A-Za-z_][A-Za-z0-9_]*)/g)) {
      if (!m[1].startsWith('__')) found.push(m[1]);
    }
  } else if (['swift', 'dart'].includes(ext)) {
    for (const m of text.matchAll(/^\s*(?:public|open|abstract|final)?\s*(?:class|struct|protocol|enum|mixin|extension|actor|func)\s+([A-Za-z_][A-Za-z0-9_]*)/gm)) {
      found.push(m[1]);
    }
  } else if (['ex', 'exs'].includes(ext)) {
    for (const m of text.matchAll(/^\s*(?:defmodule|def)\s+([A-Za-z_][A-Za-z0-9_.]*)/gm)) {
      found.push(m[1]);
    }
  }
  return [...new Set(found)].slice(0, 8);
}

function nodeRoleLabel(node) {
  if (!node) return '';
  if (node.isEntry) return 'Entry Point';
  if (node.isTest) return 'Test Suite';
  if (node.isConfig) return 'Config';
  if (node.isDead) return 'Unlinked';
  if (node.fanIn >= 3) return 'Core Hub';
  return 'Module';
}

const nodeRadius = (n) => 6 + Math.sqrt(n.fanIn || 0) * 3.8 + (n.isEntry ? 3 : 0);

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Curved link between the edges of two nodes. */
function linkPath(d) {
  const dx = d.target.x - d.source.x;
  const dy = d.target.y - d.source.y;
  const dist = Math.hypot(dx, dy) || 1;
  const ux = dx / dist;
  const uy = dy / dist;
  const rSrc = nodeRadius(d.source) + 3;
  const rTgt = nodeRadius(d.target) + 8;
  if (dist <= rSrc + rTgt) return `M${d.source.x},${d.source.y}L${d.target.x},${d.target.y}`;
  const x1 = d.source.x + ux * rSrc;
  const y1 = d.source.y + uy * rSrc;
  const x2 = d.target.x - ux * rTgt;
  const y2 = d.target.y - uy * rTgt;
  const curve = Math.min(24, dist * 0.12);
  const cx = (x1 + x2) / 2 - uy * curve;
  const cy = (y1 + y2) / 2 + ux * curve;
  return `M${x1},${y1} Q${cx},${cy} ${x2},${y2}`;
}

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
  const uniq = extractSymbols(text, node.path).slice(0, 4);

  let role = `Module in ${dir}`;
  if (/^(package\.json|pom\.xml|build\.gradle(\.kts)?|Cargo\.toml|go\.mod|pyproject\.toml|composer\.json|Gemfile|pubspec\.yaml|CMakeLists\.txt|Makefile)$/i.test(name)) {
    role = 'Project manifest defining build configuration, entry points, and dependencies';
  } else if (/^Dockerfile/i.test(name) || /^(docker-)?compose\.ya?ml$/i.test(name)) {
    role = 'Container configuration defining how the app is built and run';
  } else if (/\.(fxml|xaml)$/i.test(name)) {
    role = `UI layout definition in ${dir}`;
  } else if (node.isEntry) {
    role = `Entry point initializing and wiring together ${dir}`;
  } else if (node.isTest) {
    role = 'Automated test suite verifying behavior and edge cases';
  } else if (node.isConfig) {
    role = `Configuration file in ${dir}`;
  } else if (node.isDead) {
    role = 'Currently unimported by other source files in this graph';
  } else if (node.fanIn >= 3) {
    role = `Core hub imported by ${node.fanIn} other files across the repo`;
  }

  const expStr = uniq.length ? ` Defines ${uniq.map((e) => `\`${e}\``).join(', ')}.` : '';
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
  const liveAi = useLiveAi();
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
  const [activeType, setActiveType] = useState(null);
  const [spread, setSpread] = useState(85);
  const [linkLen, setLinkLen] = useState(125);
  const [paused, setPaused] = useState(false);

  const [selectedId, setSelectedId] = useState(null);
  const [hovered, setHovered] = useState(null);

  // Unified repo chat (shared across Graph repo traces, Graph file Q&A, and Code view drawer)
  const thread = chatThread(branch?.commitSha, liveAi);
  const chatMessages = useRepoChat(owner, name, thread);
  const [fileText, setFileText] = useState('');
  const [aiBrief, setAiBrief] = useState('');
  const [busyByPath, setBusyByPath] = useState({});
  const [errByPath, setErrByPath] = useState({});
  const [aiInput, setAiInput] = useState('');
  const [sideTab, setSideTab] = useState('links'); // file panel: connections | chat
  const [repoTab, setRepoTab] = useState('overview'); // repo panel: overview | chat

  // "Ask the repo": an ordered walk through the files a question is about
  const [flow, setFlow] = useState(null);
  const [activeFlowId, setActiveFlowId] = useState(null);
  const [flowIdx, setFlowIdx] = useState(0);
  const [flowQ, setFlowQ] = useState('');
  const [repoAskInput, setRepoAskInput] = useState('');
  const [flowBusy, setFlowBusy] = useState(false);
  const [flowErr, setFlowErr] = useState('');
  const flowDrawRef = useRef(null);
  const flowMoved = useRef(false);
  const repoChatScrollRef = useRef(null);

  useEffect(() => {
    setFlow(null);
    setActiveFlowId(null);
    setFlowIdx(0);
    setFlowErr('');
  }, [owner, name, branch?.commitSha]);

  useEffect(() => {
    if (repoChatScrollRef.current) repoChatScrollRef.current.scrollTop = repoChatScrollRef.current.scrollHeight;
    if (chatScrollRef.current) chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
  }, [chatMessages, flowBusy, busyByPath, repoTab, sideTab]);

  // One-paragraph AI summary per file: hot files preload, niche files load when clicked.
  const aiOn = Boolean(demo || liveAi);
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
        // If one language dominates (e.g. a Java/Python/Go repo) and there are multiple folders/packages,
        // auto-color by folder so architectural clusters are visually distinct instead of one uniform color.
        if (res.nodes.length >= 6 && res.folders.length >= 2) {
          const counts = new Map();
          for (const n of res.nodes) {
            const t = fileTypeOf(n);
            counts.set(t, (counts.get(t) || 0) + 1);
          }
          const topCount = Math.max(...counts.values());
          setColorBy(topCount / res.nodes.length >= 0.65 ? 'folder' : 'language');
        } else {
          setColorBy('language');
        }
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

  // Time machine: scrub the commit history on this same graph
  const hist = useRepoHistory({ owner, name, repo, branch, tree, graph, hideTests, hideConfig });
  const histLayerRef = useRef(null);
  const histOnRef = useRef(false);
  const histFitted = useRef(false);
  histOnRef.current = hist.on;

  const langCounts = useMemo(() => {
    const counts = new Map();
    (visible.nodes || []).forEach((n) => {
      const l = fileTypeOf(n);
      counts.set(l, (counts.get(l) || 0) + 1);
    });
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [visible.nodes]);

  const entryNodes = useMemo(
    () => (visible.nodes || []).filter((n) => n.isEntry).sort((a, b) => b.fanIn - a.fanIn || b.fanOut - a.fanOut),
    [visible.nodes],
  );

  const nodeById = useMemo(
    () => new Map((graph?.nodes || []).map((n) => [n.id, n])),
    [graph],
  );

  // Top hub nodes for the empty-state quick picks
  const topHubs = useMemo(
    () => [...(visible.nodes || [])].sort((a, b) => b.fanIn - a.fanIn || b.fanOut - a.fanOut).slice(0, 6),
    [visible.nodes],
  );

  // a flow (from "Ask the repo") takes over the tour card; otherwise it's the guided tour from the parent
  const tour = flow || tourProp;
  const tourIndex = flow ? flowIdx : tourIndexProp;
  const onTourJump = flow ? (i) => { flowMoved.current = true; setFlowIdx(Math.max(0, Math.min(flow.stops.length - 1, i))); } : onTourJumpProp;
  const onTourClose = flow
    ? () => { setFlow(null); setActiveFlowId(null); setFlowIdx(0); setSelectedId(null); }
    : () => { setSelectedId(null); onTourCloseProp?.(); };
  const activeTourStop = tour?.stops?.[tourIndex] || null;
  const focusId = activeTourStop?.path || selectedId;
  const prevTourRef = useRef(tour);

  const selectedNode = useMemo(
    () => (selectedId && !hist.on ? graph?.nodes.find((n) => n.id === selectedId) : null),
    [graph, selectedId, hist.on],
  );

  const aiBusy = selectedNode ? Boolean(busyByPath[selectedNode.path]) : false;
  const aiErr = selectedNode ? (errByPath[selectedNode.path] || null) : null;
  const exchangeCount = Math.ceil(chatMessages.length / 2);

  const ensureBrief = useCallback(async (node, hot = false) => {
    if (!aiOn || !node || briefReq.current.has(node.path)) return;
    briefReq.current.add(node.path);
    setBriefs((b) => ({ ...b, [node.path]: { status: 'loading', hot } }));
    try {
      const tn = tree.nodes.get(node.path);
      const res = await getFileText(owner, name, branch.commitSha, node.path, { size: tn?.size, isPrivate: repo.private }).catch(() => null);
      const content = res?.text || '';
      const out = !liveAi
        ? await demoAskAboutFile({ path: node.path, content, question: BRIEF_QUESTION, repoPaths })
        : await askAboutFile({ owner, name, commitSha: branch.commitSha, path: node.path, content, question: BRIEF_QUESTION, repoPaths, history: [] });
      const text = String(out.answer || '').trim();
      setBriefs((b) => ({ ...b, [node.path]: { status: 'ready', text, hot } }));
    } catch {
      setBriefs((b) => ({ ...b, [node.path]: { status: 'error', hot } }));
    }
  }, [aiOn, liveAi, owner, name, branch.commitSha, repo.private, tree, repoPaths]);

  // new repo / commit: forget cached summaries
  useEffect(() => {
    briefReq.current = new Set();
    setBriefs({});
    setBusyByPath({});
    setErrByPath({});
  }, [owner, name, branch.commitSha, liveAi]);

  // preload the hot files one by one (quietly, so it never fights a click)
  useEffect(() => {
    if (status !== 'ready' || !aiOn) return undefined;
    const hot = topHubs.slice(0, liveAi ? HOT_PRELOAD.live : HOT_PRELOAD.demo);
    let cancelled = false;
    (async () => {
      for (const node of hot) {
        if (cancelled) return;
        await ensureBrief(node, true);
        await new Promise((r) => setTimeout(r, liveAi ? 1500 : 500));
      }
    })();
    return () => { cancelled = true; };
  }, [status, aiOn, liveAi, topHubs, ensureBrief]);

  // clicking any star summarizes it right away (no-op if it was already preloaded)
  useEffect(() => { if (selectedNode) ensureBrief(selectedNode, false); }, [selectedNode, ensureBrief]);

  // Load file text + compute instant AI brief whenever selectedNode changes (preserving per-file chat history)
  useEffect(() => {
    if (!selectedNode) {
      setFileText('');
      setAiBrief('');
      setAiInput('');
      return;
    }
    setAiInput('');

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

  const colorOf = useCallback((d) => {
    if (colorBy === 'folder') return folderColors.get(d.folder) || '#c084fc';
    if (colorBy === 'size') {
      if (d.fanIn >= 4) return '#fb7185';
      if (d.fanIn >= 2) return '#fbbf24';
      if (d.fanIn === 1) return '#38bdf8';
      return '#818cf8';
    }
    return LANG_COLORS[fileTypeOf(d)] || LANG_COLORS.Other;
  }, [colorBy, folderColors]);

  const fileSymbols = useMemo(
    () => (selectedNode ? extractSymbols(fileText, selectedNode.path) : []),
    [selectedNode, fileText],
  );

  const flyToNode = useCallback((id, scale = 1.32) => {
    const svgEl = svgRef.current;
    const zoom = zoomRef.current;
    if (!svgEl || !zoom || histOnRef.current) return;
    const target = simNodesRef.current.find((n) => n.id === id);
    if (!target || target.x == null || target.y == null) return;
    const { width, height } = svgEl.getBoundingClientRect();
    const tx = width / 2 - target.x * scale;
    const ty = height / 2 - target.y * scale + (tour ? 58 : 34);
    d3.select(svgEl)
      .transition()
      .duration(620)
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
    setActiveType(null);
    setSpread(85);
    setLinkLen(125);
    setPaused(false);
    setSelectedId(null);
    setTimeout(fitView, 80);
  }, [fitView]);

  function replayHistoryItem(item) {
    if (!item?.stops?.length) return;
    flowMoved.current = false;
    setFlowIdx(0);
    setSelectedId(null);
    setActiveFlowId(item.id);
    setFlow({ kind: 'flow', question: item.question || item.text, intro: item.text || item.intro, stops: item.stops, demoPreview: item.mode === 'demo' });
  }

  function handleClearChat() {
    clearRepoChat(owner, name, thread);
    setErrByPath({});
    setFlowErr('');
    if (flow) {
      setFlow(null);
      setActiveFlowId(null);
      setFlowIdx(0);
    }
  }

  async function askFlow(qText) {
    const q = qText.trim();
    if (!q || flowBusy || !graph) return;
    setFlowErr('');

    // Reuse an identical trace already in chat for this repo/commit
    const existing = chatMessages.find(
      (m) => m.role === 'assistant' && m.stops?.length && m.mode !== 'local' && m.question?.toLowerCase() === q.toLowerCase(),
    );
    if (existing) {
      setRepoTab('ask');
      setFlowQ('');
      setRepoAskInput('');
      replayHistoryItem(existing);
      return;
    }

    appendRepoChat(owner, name, thread, {
      role: 'user',
      text: q,
      scope: 'repo',
    });
    setFlowQ('');
    setRepoAskInput('');
    setFlowBusy(true);
    setRepoTab('ask');
    setSelectedId(null);
    try {
      const offline = localFlow(q, graph.nodes);
      if (!offline && !liveAi) {
        setFlowErr('No files match that. Try other words, like “start”, “config”, or a filename.');
        return;
      }
      let result = offline;
      let mode = liveAi ? 'local' : 'demo';
      if (liveAi) {
        try {
          // Send likely files with matching lines (or top entries/hubs for broad architectural questions)
          const { all, ranked } = rankFiles(q, graph.nodes);
          const fallbackNodes = [...graph.nodes]
            .filter((n) => !n.isTest)
            .sort((a, b) => Number(b.isEntry) - Number(a.isEntry) || (b.fanIn + b.fanOut) - (a.fanIn + a.fanOut))
            .slice(0, 8)
            .map((node) => ({ node }));
          const top = ranked.length ? ranked.slice(0, 8) : fallbackNodes;
          const picked = new Set(top.map((r) => r.node.path));
          const candidates = await Promise.all(top.map(async ({ node }) => {
            const tn = tree.nodes.get(node.path);
            const res = await getFileText(owner, name, branch.commitSha, node.path, { size: tn?.size, isPrivate: repo.private }).catch(() => null);
            const lines = (res?.text || '').split('\n');
            const matched = all.length
              ? lines.filter((l) => all.some((t) => l.toLowerCase().includes(t))).slice(0, 3)
              : lines.filter((l) => l.trim()).slice(0, 3);
            const snippets = matched.map((l) => l.trim().slice(0, 140));
            return { path: node.path, snippets, imports: node.imports.filter((x) => picked.has(x)) };
          }));
          const ai = await askRepoFlow({ owner, name, commitSha: branch.commitSha, question: q, candidates });
          if (ai?.stops?.length) {
            result = { kind: 'flow', question: q, intro: ai.intro || offline?.intro || '', stops: ai.stops };
            mode = 'ai';
          }
        } catch (e) {
          if (offline) setFlowErr(`${friendly(e)} Showing a keyword trace instead.`);
          else { setFlowErr(friendly(e)); return; }
        }
      }
      if (!result?.stops?.length) {
        setFlowErr('Could not map that question to files in this repo. Try different keywords.');
        return;
      }

      const saved = appendRepoChat(owner, name, thread, {
        role: 'assistant',
        text: result.intro || '',
        scope: 'repo',
        question: q,
        stops: result.stops,
        mode,
      });
      flowMoved.current = false;
      setFlowIdx(0);
      setSelectedId(null);
      setActiveFlowId(saved?.id || null);
      setFlow({ ...result, demoPreview: mode === 'demo' });
    } finally {
      setFlowBusy(false);
    }
  }

  async function sendNodeQuestion(qText) {
    const q = qText.trim();
    if (!q || aiBusy || !selectedNode || !aiOn) return;
    const targetPath = selectedNode.path;
    const priorHistory = chatMessages.slice(-8).map((m) => ({ role: m.role, text: m.text }));
    const contentSnap = fileText;
    setErrByPath((prev) => ({ ...prev, [targetPath]: null }));
    setSideTab('chat');
    appendRepoChat(owner, name, thread, {
      role: 'user',
      text: q,
      scope: 'file',
      path: targetPath,
    });
    setAiInput('');
    setBusyByPath((prev) => ({ ...prev, [targetPath]: true }));
    try {
      const res = !liveAi
        ? await demoAskAboutFile({ path: targetPath, content: contentSnap, question: q, repoPaths })
        : await askAboutFile({
            owner,
            name,
            commitSha: branch.commitSha,
            path: targetPath,
            content: contentSnap,
            question: q,
            repoPaths,
            history: priorHistory,
          });
      appendRepoChat(owner, name, thread, {
        role: 'assistant',
        text: res.answer,
        mode: liveAi ? 'ai' : 'demo',
        scope: 'file',
        path: targetPath,
      });
    } catch (e) {
      setErrByPath((prev) => ({ ...prev, [targetPath]: e }));
    } finally {
      setBusyByPath((prev) => ({ ...prev, [targetPath]: false }));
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

    const dense = nodes.length >= 30 || edges.length >= 60;
    const uniqFolders = [...new Set(nodes.map((n) => n.folder))];
    const clusterPos = new Map();
    const orbitR = uniqFolders.length > 1 ? (dense ? 240 + uniqFolders.length * 22 : 160) : 0;
    uniqFolders.forEach((f, i) => {
      const a = (i / Math.max(1, uniqFolders.length)) * Math.PI * 2;
      clusterPos.set(f, { x: Math.cos(a) * orbitR, y: Math.sin(a) * orbitR });
    });

    const defs = svg.append('defs');
    const glow = defs.append('filter').attr('id', 'starGlow').attr('x', '-70%').attr('y', '-70%').attr('width', '240%').attr('height', '240%');
    glow.append('feGaussianBlur').attr('stdDeviation', '3.5').attr('result', 'blur');
    const merge = glow.append('feMerge');
    merge.append('feMergeNode').attr('in', 'blur');
    merge.append('feMergeNode').attr('in', 'SourceGraphic');

    // Stronger multi-layer bloom so entry points shine visibly brighter than regular files
    const entryGlow = defs.append('filter').attr('id', 'entryGlow').attr('x', '-140%').attr('y', '-140%').attr('width', '380%').attr('height', '380%');
    entryGlow.append('feGaussianBlur').attr('stdDeviation', '8').attr('result', 'wideBlur');
    entryGlow.append('feGaussianBlur').attr('in', 'SourceGraphic').attr('stdDeviation', '3').attr('result', 'tightBlur');
    const eMerge = entryGlow.append('feMerge');
    eMerge.append('feMergeNode').attr('in', 'wideBlur');
    eMerge.append('feMergeNode').attr('in', 'tightBlur');
    eMerge.append('feMergeNode').attr('in', 'SourceGraphic');

    defs.append('marker')
      .attr('id', 'sg-arrow')
      .attr('viewBox', '0 -4 8 8')
      .attr('refX', 7)
      .attr('refY', 0)
      .attr('markerWidth', 5.5)
      .attr('markerHeight', 5.5)
      .attr('orient', 'auto')
      .append('path')
      .attr('d', 'M0,-3.5L7.5,0L0,3.5Z')
      .attr('fill', '#94a3b8')
      .attr('fill-opacity', 0.65);

    defs.append('marker')
      .attr('id', 'sg-arrow-hot')
      .attr('viewBox', '0 -4 8 8')
      .attr('refX', 7)
      .attr('refY', 0)
      .attr('markerWidth', 6)
      .attr('markerHeight', 6)
      .attr('orient', 'auto')
      .append('path')
      .attr('d', 'M0,-3.5L7.5,0L0,3.5Z')
      .attr('fill', '#c79bff')
      .attr('fill-opacity', 0.95);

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
      .selectAll('path')
      .data(edges)
      .join('path')
      .attr('class', 'sg-link')
      .attr('marker-end', 'url(#sg-arrow)');

    const nodeG = g.append('g')
      .attr('class', 'sg-nodes')
      .selectAll('g')
      .data(nodes, (d) => d.id)
      .join('g')
      .attr('class', (d) => `sg-node${d.isEntry ? ' is-entry' : ''}`)
      .style('cursor', 'pointer');

    nodeG.filter((d) => d.isEntry)
      .append('circle')
      .attr('class', 'sg-entry-pulse')
      .attr('r', (d) => nodeRadius(d) + 9)
      .attr('fill', 'none')
      .attr('stroke', (d) => colorOf(d));

    nodeG.append('circle').attr('class', 'sg-halo').attr('r', (d) => nodeRadius(d) + 6).attr('fill', 'none');
    nodeG.append('circle').attr('class', 'sg-ring').attr('r', (d) => nodeRadius(d) + 12).attr('fill', 'none');
    nodeG.append('circle')
      .attr('class', 'sg-dot')
      .attr('r', (d) => nodeRadius(d))
      .attr('fill', (d) => colorOf(d))
      .attr('filter', (d) => (d.isEntry ? 'url(#entryGlow)' : d.fanIn >= 3 ? 'url(#starGlow)' : null));

    // Bright white-hot core on entry points so they visibly glow brighter than regular dots
    nodeG.filter((d) => d.isEntry)
      .append('circle')
      .attr('class', 'sg-entry-core')
      .attr('r', (d) => Math.max(3, nodeRadius(d) * 0.44))
      .attr('fill', '#ffffff')
      .attr('fill-opacity', 0.85)
      .style('pointer-events', 'none');

    nodeG.append('text')
      .attr('class', 'sg-label')
      .attr('dy', (d) => nodeRadius(d) + 18)
      .attr('text-anchor', 'middle')
      .text((d) => d.name);

    const hasEntries = nodes.some((n) => n.isEntry);
    const effLinkLen = dense ? Math.max(linkLen, 128) : linkLen;
    const effSpread = dense ? Math.max(spread, 150) : spread;
    const collidePad = dense ? 46 : 34;
    const clusterStr = uniqFolders.length >= 3 ? (dense ? 0.16 : 0.1) : 0.06;
    const sim = d3.forceSimulation(nodes)
      .force('link', d3.forceLink(edges).id((d) => d.id).distance(effLinkLen).strength(dense ? 0.28 : 0.45))
      .force('charge', d3.forceManyBody().strength(-effSpread * 4.4))
      .force('collide', d3.forceCollide().radius((d) => nodeRadius(d) + collidePad).iterations(3))
      .force('x', d3.forceX((d) => clusterPos.get(d.folder)?.x || 0).strength(clusterStr))
      .force('y', d3.forceY((d) => clusterPos.get(d.folder)?.y || 0).strength(clusterStr))
      .force('radial', hasEntries && !dense ? d3.forceRadial((d) => (d.isEntry ? 0 : Math.min(d.depth || 1, 3) * 125), 0, 0).strength((d) => (d.isEntry ? 0.22 : 0.08)) : null)
      .force('center', d3.forceCenter(0, 0));
    simRef.current = sim;

    sim.stop();
    for (let i = 0; i < (dense ? 200 : 140); i += 1) sim.tick();

    const updatePositions = () => {
      link.attr('d', linkPath);
      nodeG.attr('transform', (d) => `translate(${d.x},${d.y})`);
      flowDrawRef.current?.();
      histLayerRef.current?.redraw();
    };
    updatePositions();

    const drag = d3.drag()
      .on('start', (event, d) => {
        if (!event.active && !paused && !histOnRef.current) sim.alphaTarget(0.25).restart();
        d.fx = d.x; d.fy = d.y;
      })
      .on('drag', (event, d) => {
        d.fx = event.x; d.fy = event.y;
        if (paused || histOnRef.current) { d.x = event.x; d.y = event.y; updatePositions(); }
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

  // Past versions: deleted files + old links are drawn on top, today's nodes keep their places
  useEffect(() => {
    if (status !== 'ready' || !hist.on || !svgRef.current) return undefined;
    simRef.current?.stop();
    const heads = simNodesRef.current;
    const lifeOf = (p) => hist.model.life.get(p);
    const ghosts = hist.ghosts.map((g) => ({ ...g }));
    placeGhosts(ghosts, heads, lifeOf);
    simNodesRef.current = [...heads, ...ghosts];
    histLayerRef.current = createHistoryLayer(svgRef.current, { heads, ghosts, radius: nodeRadius, colorOf, linkPath, onSelect: setSelectedId, onHover: setHovered });
    if (!histFitted.current && ghosts.length) { histFitted.current = true; fitView(); }
    return () => {
      histLayerRef.current?.destroy();
      histLayerRef.current = null;
      simNodesRef.current = heads;
      setHovered(null);
      setSelectedId((id) => (id && !heads.some((n) => n.id === id) ? null : id));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, visible, hist.on, hist.ghosts]);

  useEffect(() => {
    if (hist.view) histLayerRef.current?.update(hist.view);
  }, [hist.view, hist.ghosts, visible, status]);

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

  // Visual style updates (also highlights direct connections on hover when nothing is locked)
  useEffect(() => {
    if (!svgRef.current || status !== 'ready') return;
    const svg = d3.select(svgRef.current);
    const q = filterText.trim().toLowerCase();
    const dense = visible.edges.length >= 60;

    const effectiveFocusId = focusId || hovered?.id || null;
    const focusNode = !effectiveFocusId ? null
      : hist.view ? hist.view.nodes.get(effectiveFocusId) : visible.nodes.find((n) => n.id === effectiveFocusId);
    const neighborSet = new Set();
    if (focusNode) {
      neighborSet.add(focusNode.id);
      focusNode.imports.forEach((p) => neighborSet.add(p));
      focusNode.importedBy.forEach((p) => neighborSet.add(p));
    }

    const flowSet = flow?.stops?.length ? new Set(flow.stops.map((st) => st.path)) : null;
    svg.selectAll('.sg-dot').attr('fill', (d) => colorOf(d));
    svg.selectAll('.sg-entry-pulse').attr('stroke', (d) => colorOf(d));
    svg.selectAll('.sg-label').style('display', showLabels ? null : 'none');

    svg.selectAll('.sg-node')
      .classed('is-focus', (d) => d.id === focusId)
      .classed('is-dead', (d) => graveyard && d.isDead)
      .classed('is-dim', (d) => {
        if (flowSet) return !flowSet.has(d.id);
        if (q) return !d.path.toLowerCase().includes(q);
        if (activeType) return fileTypeOf(d) !== activeType;
        if (graveyard) return !d.isDead;
        if (focusNode) return !neighborSet.has(d.id);
        return false;
      });

    svg.selectAll('.sg-link')
      .classed('is-dense', dense && !focusNode)
      .classed('is-hot', (d) => {
        if (!focusNode) return false;
        const s = typeof d.source === 'object' ? d.source.id : d.source;
        const t = typeof d.target === 'object' ? d.target.id : d.target;
        return s === focusNode.id || t === focusNode.id;
      })
      .attr('marker-end', (d) => {
        if (!focusNode) return dense ? null : 'url(#sg-arrow)';
        const s = typeof d.source === 'object' ? d.source.id : d.source;
        const t = typeof d.target === 'object' ? d.target.id : d.target;
        return (s === focusNode.id || t === focusNode.id) ? 'url(#sg-arrow-hot)' : 'url(#sg-arrow)';
      })
      .classed('is-dim', (d) => {
        if (flowSet || graveyard || q || activeType) return true;
        if (!focusNode) return false;
        const s = typeof d.source === 'object' ? d.source.id : d.source;
        const t = typeof d.target === 'object' ? d.target.id : d.target;
        return s !== focusNode.id && t !== focusNode.id;
      });
  }, [colorOf, showLabels, focusId, hovered, graveyard, filterText, activeType, visible, status, flow, hist.view, hist.ghosts]);

  // Clear selection & zoom back out whenever a Guided Tour or Flow ends
  useEffect(() => {
    if (prevTourRef.current && !tour) {
      setSelectedId(null);
      setTimeout(fitView, 60);
    }
    prevTourRef.current = tour;
  }, [tour, fitView]);

  // Fly camera when tour stop changes (a flow first shows all its stops together, then steps through them)
  useEffect(() => {
    if (status !== 'ready' || !activeTourStop?.path) return undefined;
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

  const canAsk = aiOn;

  return (
    <section className="sg-layout" aria-label="Repository dependency graph">
      {/* Main Cosmic Canvas */}
      <div className="sg-stage">
        <div className="sg-aurora" aria-hidden="true" />
        <svg ref={svgRef} className="sg-svg" />

        {/* Top-left node/link counter pill */}
        <div className="sg-pill mono">
          <i className="sg-live-dot" />
          <span>{count(hist.view ? hist.view.alive.size : visible.nodes.length, 'node')} · {count(hist.view ? hist.view.edges.length : visible.edges.length, 'link')}</span>
          {hovered && <span className="sg-pill-sep">· {hovered.path}</span>}
        </div>

        {/* AI summary strip: the clicked file's summary (hot files are already loaded, niche ones load on click) */}
        {!tour && aiOn && !selectedNode && !hist.on && (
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
                {demo && !liveAi && <AnswerTag message={{ role: 'assistant', mode: 'demo' }} />}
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
          {canUseAI && !tour && !hist.on && (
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
                  {[['language', 'File type'], ['folder', 'Folder'], ['size', 'Imports']].map(([m, label]) => (
                    <button key={m} className={colorBy === m ? 'act' : ''} onClick={() => setColorBy(m)}>
                      {label}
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
                <span className="tour-badge mono">{tour.demoPreview ? 'DEMO ' : ''}{tour.kind === 'flow' ? 'FLOW' : 'TOUR'} · {tourIndex + 1} / {tour.stops.length}</span>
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
        {!tour && !hist.on && (
          <form className="sg-ask-repo" onSubmit={(e) => { e.preventDefault(); askFlow(flowQ); }}>
            {!flowBusy && !flowQ && (
              <div className="sg-ask-ex">
                {REPO_ASK_PROMPTS.map((q) => (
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
                placeholder="Ask the repo: how does it start, or how do files connect?"
                aria-label="Ask the repo a question"
                disabled={flowBusy}
                maxLength={300}
              />
              <button className="btn main sm" type="submit" disabled={flowBusy || !flowQ.trim()}>{flowBusy ? 'Sending…' : 'Send'}</button>
            </div>
            {flowErr && <p className="sg-ask-err">{flowErr}</p>}
          </form>
        )}

        {/* Bottom-left legend pill */}
        <div className="sg-legend-pill mono">
          {hist.on ? (
            <>
              <span><i style={{ background: 'var(--amber)' }} />just added</span>
              <span><i style={{ background: 'var(--sky)' }} />changed</span>
              <span><i style={{ background: 'var(--risk)' }} />deleted</span>
            </>
          ) : colorBy === 'language'
            ? langCounts.slice(0, 6).map(([l]) => (
                <button
                  key={l}
                  type="button"
                  className={`sg-leg-btn ${activeType === l ? 'act' : ''}`}
                  onClick={() => setActiveType((prev) => (prev === l ? null : l))}
                  title={activeType === l ? 'Show all file types' : `Highlight ${l} files`}
                >
                  <i style={{ background: LANG_COLORS[l] || LANG_COLORS.Other }} />{l}
                </button>
              ))
            : colorBy === 'folder'
              ? graph.folders.slice(0, 6).map((f) => (
                  <span key={f}><i style={{ background: folderColors.get(f) }} />{f}</span>
                ))
              : (
                <>
                  <span><i style={{ background: '#fb7185' }} />4+ imports</span>
                  <span><i style={{ background: '#fbbf24' }} />2-3</span>
                  <span><i style={{ background: '#38bdf8' }} />1</span>
                  <span><i style={{ background: '#818cf8' }} />0</span>
                </>
              )}
          {entryNodes.length > 0 && !hist.on && (
            <span className="sg-leg-entry" title="Brighter glowing nodes mark entry points where the app starts">
              <i className="sg-entry-dot" />Entry
            </span>
          )}
        </div>

        {/* Bottom-right zoom controls (+ - Fit) */}
        <div className="sg-zoom-bar mono">
          <button onClick={() => zoomBy(1.3)} aria-label="Zoom in" title="Zoom in">+</button>
          <button onClick={() => zoomBy(0.76)} aria-label="Zoom out" title="Zoom out">−</button>
          <button onClick={fitView} title="Fit graph">Fit</button>
        </div>
      </div>

      <HistoryBar hist={hist} disabled={Boolean(tour)} onMove={() => setSelectedId(null)} />

      {/* Right-side Graph Overview & File Inspector Panel */}
      <aside className="sg-intel" aria-label="Graph inspector">
        {hist.on ? (
          <HistoryPanel hist={hist} owner={owner} name={name} selectedId={selectedId} onSelect={setSelectedId} onOpenFile={onOpenFile} />
        ) : (<>
        <div className="sg-ctrl-head mono">
          {selectedNode ? (
            <span className="sg-head-role">
              <i
                className={`sg-role-dot ${selectedNode.isEntry ? 'is-entry' : ''}`}
                style={{ '--c': colorOf(selectedNode) }}
              />
              {nodeRoleLabel(selectedNode)}
            </span>
          ) : (
            <span>{repoTab === 'ask' ? 'REPO CHAT' : 'GRAPH OVERVIEW'}</span>
          )}
          {selectedNode ? (
            <button className="btn sm" onClick={() => setSelectedId(null)} aria-label="Back to overview" title="Back to overview">✕</button>
          ) : activeType ? (
            <button className="btn sm" onClick={() => setActiveType(null)}>Clear filter</button>
          ) : (
            <span className="muted">{visible.nodes.length} files</span>
          )}
        </div>

        {!selectedNode ? (
          <div className="sg-intel-body sg-repo-panel">
            <div className="sg-tabs" role="tablist" aria-label="Repository panel">
              <button role="tab" aria-selected={repoTab === 'overview'} className={repoTab === 'overview' ? 'on' : ''} onClick={() => setRepoTab('overview')}>
                Overview
              </button>
              <button role="tab" aria-selected={repoTab === 'ask'} className={repoTab === 'ask' ? 'on' : ''} onClick={() => setRepoTab('ask')}>
                ✦ Chat {exchangeCount > 0 && <em className="mono">{exchangeCount}</em>}
              </button>
            </div>

            {repoTab === 'overview' ? (
              <div className="sg-intel-empty">
                {/* Compact 4-up architecture metrics */}
                <div className="sg-ov-metrics">
                  <div className="sg-ov-metric">
                    <b>{visible.nodes.length}</b>
                    <span className="mono">files</span>
                  </div>
                  <div className="sg-ov-metric">
                    <b>{visible.edges.length}</b>
                    <span className="mono">links</span>
                  </div>
                  <div className="sg-ov-metric accent-entry">
                    <b>{entryNodes.length}</b>
                    <span className="mono">entries</span>
                  </div>
                  <div className="sg-ov-metric">
                    <b>{graph.folders.length}</b>
                    <span className="mono">folders</span>
                  </div>
                </div>

                {/* Entry points: where execution starts */}
                {entryNodes.length > 0 && (
                  <div className="sg-ov-sec">
                    <div className="sg-sec-row">
                      <span className="mono sg-kicker">ENTRY POINTS</span>
                      <span className="mono sg-sec-hint">brightest nodes</span>
                    </div>
                    <ul className="sg-entry-list">
                      {entryNodes.slice(0, 5).map((e) => (
                        <li key={e.id}>
                          <button onClick={() => { setSelectedId(e.id); flyToNode(e.id, 1.32); }}>
                            <span className="sg-hub-name mono">
                              <i className="sg-entry-beacon" style={{ '--c': colorOf(e) }} />
                              <span>{e.name}</span>
                            </span>
                            <span className="mono sg-entry-io">{e.fanIn} in · {e.fanOut} out</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Top connected hubs with proportional visual meters */}
                {topHubs.length > 0 && (() => {
                  const maxDeg = Math.max(1, ...topHubs.map((h) => h.fanIn + h.fanOut));
                  return (
                    <div className="sg-ov-sec">
                      <span className="mono sg-kicker">MOST CONNECTED</span>
                      <ul className="sg-hub-list">
                        {topHubs.map((h) => {
                          const deg = h.fanIn + h.fanOut;
                          const pct = Math.max(8, Math.round((deg / maxDeg) * 100));
                          return (
                            <li key={h.id}>
                              <button onClick={() => { setSelectedId(h.id); flyToNode(h.id, 1.32); }}>
                                <div className="sg-hub-top">
                                  <span className="sg-hub-name mono">
                                    <i className={h.isEntry ? 'sg-entry-beacon' : ''} style={{ background: colorOf(h), '--c': colorOf(h) }} />
                                    {h.name}
                                  </span>
                                  <span className="mono muted">{h.fanIn} in · {h.fanOut} out</span>
                                </div>
                                <div className="sg-hub-meter" aria-hidden="true">
                                  <i style={{ width: `${pct}%`, background: colorOf(h) }} />
                                </div>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })()}
              </div>
            ) : (
              <>
                <div className="sg-pane sg-trace-pane" ref={repoChatScrollRef}>
                  {demo && !liveAi && <DemoNotice owner={owner} name={name} />}
                  {chatMessages.length > 0 && (
                    <div className="sg-chat-bar mono">
                      <span>{exchangeCount} {exchangeCount === 1 ? 'exchange' : 'exchanges'}</span>
                      <button type="button" className="sg-clear-link mono" onClick={handleClearChat}>
                        clear all
                      </button>
                    </div>
                  )}

                  {chatMessages.length === 0 && !flowBusy && (
                    <div className="sg-chat-empty">
                      <p className="sg-none">
                        One chat for <code>{owner}/{name}</code> — repo traces, file questions, and code selections all stay together here.
                      </p>
                      <div className="sg-chat-starters">
                        {REPO_ASK_PROMPTS.map((q) => (
                          <button key={q} className="sg-starter-btn" onClick={() => askFlow(q)} disabled={flowBusy}>
                            <span>{q}</span>
                            <span aria-hidden="true">→</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {chatMessages.map((m) => {
                    const isActiveTrace = Boolean(flow && activeFlowId === m.id);
                    return (
                      <div key={m.id} className={`ask-msg ${m.role} ${isActiveTrace ? 'is-active-trace' : ''}`}>
                        <div className="ask-msg-meta mono">
                          <span className="ask-who">{m.role === 'user' ? 'You' : 'RepoScope'}</span>
                          <AnswerTag message={m} />
                          {m.path && (
                            <button
                              type="button"
                              className="ask-ctx-chip"
                              onClick={() => focusOrOpenPath(m.path)}
                              title={`Focus ${m.path}`}
                            >
                              {m.path.split('/').pop()}
                              {m.selection ? `:${m.selection.start}${m.selection.end && m.selection.end !== m.selection.start ? `-${m.selection.end}` : ''}` : ''}
                            </button>
                          )}
                          {m.role === 'assistant' && m.stops?.length > 0 && (
                            <span className="ask-ctx-chip is-trace">
                              {m.stops.length}-stop trace
                            </span>
                          )}
                          {m.at && <span className="ask-msg-time">{ago(new Date(m.at).toISOString())}</span>}
                        </div>

                        {m.role === 'assistant'
                          ? <RichInline text={m.text} onPickPath={focusOrOpenPath} />
                          : <p>{m.text}</p>}

                        {m.role === 'assistant' && m.stops?.length > 0 && (
                          <>
                            <ol className="sg-trace-stops mono">
                              {m.stops.map((st, idx) => {
                                const isCurrentStop = isActiveTrace && flowIdx === idx;
                                return (
                                  <li key={`${st.path}-${idx}`}>
                                    <button
                                      type="button"
                                      className={isCurrentStop ? 'is-cur' : ''}
                                      onClick={() => {
                                        if (isActiveTrace) {
                                          flowMoved.current = true;
                                          setFlowIdx(idx);
                                        } else {
                                          focusOrOpenPath(st.path);
                                        }
                                      }}
                                      title={st.explanation || st.path}
                                    >
                                      <span className="sg-stop-num">{idx + 1}</span>
                                      <span className="sg-stop-name">{st.path.split('/').pop()}</span>
                                      {st.role && <span className="sg-stop-role">{st.role}</span>}
                                    </button>
                                  </li>
                                );
                              })}
                            </ol>
                            <div className="sg-trace-actions">
                              {isActiveTrace ? (
                                <button type="button" className="btn sm" onClick={onTourClose}>Hide from graph</button>
                              ) : (
                                <button type="button" className="btn sm main" onClick={() => replayHistoryItem(m)}>▸ Replay on graph</button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}

                  {flowBusy && (
                    <div className="ask-msg assistant">
                      <Spinner label="Tracing across the repo…" />
                    </div>
                  )}

                  {flowErr && <p className="flag r">{flowErr}</p>}
                </div>

                <div className="sg-ask-foot">
                  <form className="ask-form" onSubmit={(e) => { e.preventDefault(); askFlow(repoAskInput); }}>
                    <input
                      type="text"
                      className="field mono"
                      placeholder="Ask or trace this repo…"
                      value={repoAskInput}
                      onChange={(e) => { setRepoAskInput(e.target.value); if (flowErr) setFlowErr(''); }}
                      disabled={flowBusy}
                      maxLength={300}
                    />
                    <button className="btn main sm" type="submit" disabled={flowBusy || !repoAskInput.trim()}>
                      {flowBusy ? '…' : 'Send'}
                    </button>
                  </form>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="sg-intel-body">
            <div className="sg-id">
              <span className={`sg-ext mono ${selectedNode.isEntry ? 'is-entry' : ''}`} style={{ '--c': colorOf(selectedNode) }}>
                {(selectedNode.name.includes('.') ? selectedNode.name.split('.').pop() : 'file').slice(0, 4)}
              </span>
              <div className="sg-id-text">
                <h3 className="mono" title={selectedNode.path}>{selectedNode.name}</h3>
                <p className="mono" title={selectedNode.path}>{selectedNode.path.includes('/') ? selectedNode.path.slice(0, selectedNode.path.lastIndexOf('/') + 1) : 'repo root'}</p>
              </div>
            </div>

            <div className="sg-tags mono">
              <span>{fileTypeOf(selectedNode)}</span>
              <span>{selectedNode.folder}</span>
              {selectedNode.isEntry && <span className="t-entry">entry point</span>}
              {!selectedNode.isEntry && selectedNode.fanIn >= 3 && <span className="t-hub">hub</span>}
              {selectedNode.isDead && <span className="t-dead">unlinked</span>}
              {selectedNode.isTest && <span>test</span>}
              {selectedNode.isConfig && <span>config</span>}
            </div>

            {/* Visual dependency flow meter + file metrics */}
            {(() => {
              const total = Math.max(1, selectedNode.fanIn + selectedNode.fanOut);
              const inPct = Math.round((selectedNode.fanIn / total) * 100);
              const outPct = selectedNode.fanIn + selectedNode.fanOut === 0 ? 0 : 100 - inPct;
              return (
                <div className="sg-flow-card">
                  <div className="sg-flow-viz mono">
                    <div className="sg-flow-end">
                      <b>{selectedNode.fanIn}</b>
                      <span>used by</span>
                    </div>
                    <div className="sg-flow-mid" aria-hidden="true">
                      <span className="sg-flow-arrow">→</span>
                      <i className={`sg-flow-node ${selectedNode.isEntry ? 'is-entry' : ''}`} style={{ '--c': colorOf(selectedNode) }} />
                      <span className="sg-flow-arrow">→</span>
                    </div>
                    <div className="sg-flow-end right">
                      <b>{selectedNode.fanOut}</b>
                      <span>imports</span>
                    </div>
                  </div>
                  <div className="sg-flow-bar" aria-hidden="true">
                    <i className="in" style={{ width: `${inPct}%` }} />
                    <i className="out" style={{ width: `${outPct}%` }} />
                  </div>
                  <div className="sg-flow-meta mono">
                    <span>{num(selectedNode.lines)} lines</span>
                    <span>{selectedNode.fanIn + selectedNode.fanOut} total links</span>
                  </div>
                </div>
              );
            })()}

            <button className="btn main sg-open-btn" onClick={() => onOpenFile(selectedNode.path)}>Open code →</button>

            <div className="sg-tabs" role="tablist" aria-label="File details">
              <button role="tab" aria-selected={sideTab === 'links'} className={sideTab === 'links' ? 'on' : ''} onClick={() => setSideTab('links')}>
                Connections <em className="mono">{selectedNode.fanIn + selectedNode.fanOut}</em>
              </button>
              <button role="tab" aria-selected={sideTab === 'chat'} className={sideTab === 'chat' ? 'on' : ''} onClick={() => setSideTab('chat')}>
                ✦ Chat {exchangeCount > 0 && <em className="mono">{exchangeCount}</em>}
              </button>
            </div>

            <div className="sg-pane" ref={chatScrollRef}>
              {sideTab === 'links' && (
                <>
                  {fileSymbols.length > 0 && (
                    <div className="sg-group">
                      <span className="mono sg-kicker">Key symbols · {fileSymbols.length}</span>
                      <div className="sg-sym-list mono">
                        {fileSymbols.map((sym) => (
                          <span key={sym} className="sg-sym-chip">{sym}</span>
                        ))}
                      </div>
                    </div>
                  )}

                  {[['Used by', selectedNode.importedBy], ['Imports', selectedNode.imports]].map(([label, list]) => (
                    <div key={label} className="sg-group">
                      <span className="mono sg-kicker">{label} · {list.length}</span>
                      {list.length === 0 ? (
                        <p className="sg-none">{label === 'Used by' ? (selectedNode.isDead ? 'Nothing imports this file yet.' : 'Nothing imports this file directly.') : 'This file imports nothing from the repo.'}</p>
                      ) : (
                        <ul className="sg-rows">
                          {list.map((p) => {
                            const i = p.lastIndexOf('/');
                            const targetNode = nodeById.get(p);
                            const dotColor = targetNode ? colorOf(targetNode) : LANG_COLORS[fileTypeOf(p)];
                            return (
                              <li key={p}>
                                <button onClick={() => focusOrOpenPath(p)} title={p}>
                                  <span className="sg-row-label mono">
                                    <i className={`sg-row-dot ${targetNode?.isEntry ? 'is-entry' : ''}`} style={{ background: dotColor, '--c': dotColor }} />
                                    <span>
                                      <em>{i >= 0 ? p.slice(0, i + 1).replace(/^src\//, '') : ''}</em>
                                      {p.slice(i + 1)}
                                    </span>
                                  </span>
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
                  {demo && !liveAi && <DemoNotice owner={owner} name={name} />}
                  {chatMessages.length > 0 && (
                    <div className="sg-chat-bar mono">
                      <span>{exchangeCount} {exchangeCount === 1 ? 'exchange' : 'exchanges'}</span>
                      <button type="button" className="sg-clear-link mono" onClick={handleClearChat}>
                        clear all
                      </button>
                    </div>
                  )}
                  {chatMessages.length === 0 && !aiBusy && (
                    <div className="sg-chat-empty">
                      <p className="sg-none">Ask anything about <code>{selectedNode.name}</code> — all file questions, code selections, and repo traces live in one chat.</p>
                      {canAsk && (
                        <div className="sg-chat-starters">
                          {GRAPH_PROMPTS.map((q) => (
                            <button key={q} className="sg-starter-btn" onClick={() => sendNodeQuestion(q)} disabled={aiBusy}>
                              <span>{q}</span>
                              <span aria-hidden="true">→</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {chatMessages.map((m) => {
                    const isActiveTrace = Boolean(flow && activeFlowId === m.id);
                    return (
                      <div key={m.id} className={`ask-msg ${m.role} ${isActiveTrace ? 'is-active-trace' : ''}`}>
                        <div className="ask-msg-meta mono">
                          <span className="ask-who">{m.role === 'user' ? 'You' : 'RepoScope'}</span>
                          <AnswerTag message={m} />
                          {m.path && (
                            <button
                              type="button"
                              className="ask-ctx-chip"
                              onClick={() => focusOrOpenPath(m.path)}
                              title={`Focus ${m.path}`}
                            >
                              {m.path.split('/').pop()}
                              {m.selection ? `:${m.selection.start}${m.selection.end && m.selection.end !== m.selection.start ? `-${m.selection.end}` : ''}` : ''}
                            </button>
                          )}
                          {m.role === 'assistant' && m.stops?.length > 0 && (
                            <span className="ask-ctx-chip is-trace">
                              {m.stops.length}-stop trace
                            </span>
                          )}
                        </div>
                        {m.role === 'assistant'
                          ? <RichInline text={m.text} onPickPath={focusOrOpenPath} />
                          : <p>{m.text}</p>}
                        {m.role === 'assistant' && m.stops?.length > 0 && (
                          <>
                            <ol className="sg-trace-stops mono">
                              {m.stops.map((st, idx) => (
                                <li key={`${st.path}-${idx}`}>
                                  <button type="button" onClick={() => focusOrOpenPath(st.path)} title={st.explanation || st.path}>
                                    <span className="sg-stop-num">{idx + 1}</span>
                                    <span className="sg-stop-name">{st.path.split('/').pop()}</span>
                                    {st.role && <span className="sg-stop-role">{st.role}</span>}
                                  </button>
                                </li>
                              ))}
                            </ol>
                            <div className="sg-trace-actions">
                              {isActiveTrace ? (
                                <button type="button" className="btn sm" onClick={onTourClose}>Hide from graph</button>
                              ) : (
                                <button type="button" className="btn sm main" onClick={() => replayHistoryItem(m)}>▸ Replay on graph</button>
                              )}
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                  {aiBusy && (
                    <div className="ask-msg assistant">
                      <Spinner label={`Reading ${selectedNode.name}…`} />
                    </div>
                  )}
                  {aiErr && <p className="flag r">{friendly(aiErr)}</p>}
                </>
              )}
            </div>

            {canAsk ? (
              <div className="sg-ask-foot">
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
                <Link className="btn sm main" to={`/login?next=${encodeURIComponent(`/repo/${owner}/${name}?view=graph`)}`}>Sign in to ask</Link>
              </div>
            )}
          </div>
        )}
        </>)}
      </aside>
    </section>
  );
}
