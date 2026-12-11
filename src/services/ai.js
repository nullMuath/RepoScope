/**
 * AI features: whole-repo summary, guided tour, and per-file Q&A.
 * The model key never reaches the browser: signed-in users call the Supabase Edge Function
 * `summarize-repo`, which checks auth, enforces daily limits, and talks to Gemini.
 * In /demo mode (no login needed), lightweight local analyzers power an interactive preview.
 */
import { supabase } from './supabase';
import { AppError } from './errors';

const README_MAX = 6000;
const PATHS_MAX = 400;

let localStatusCache = { at: 0, value: { configured: false, model: 'gemini-3.5-flash-lite' } };

/** Check whether the Vite local dev AI middleware has GEMINI_API_KEY set in .env. */
export async function getLocalAiStatus(force = false) {
  if (!import.meta.env.DEV) return { configured: false, model: 'gemini-3.5-flash-lite' };
  const now = Date.now();
  if (!force && now - localStatusCache.at < 5000) return localStatusCache.value;
  try {
    const res = await fetch('/api/ai/status');
    if (res.ok) {
      const data = await res.json();
      localStatusCache = { at: now, value: { configured: Boolean(data?.configured), model: data?.model || 'gemini-3.5-flash-lite' } };
      return localStatusCache.value;
    }
  } catch { /* ignore when not running dev server */ }
  localStatusCache = { at: now, value: { configured: false, model: 'gemini-3.5-flash-lite' } };
  return localStatusCache.value;
}

export async function isLocalAiConfigured() {
  const status = await getLocalAiStatus();
  return status.configured;
}

async function invokeLocalAI(body) {
  const res = await fetch('/api/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new AppError('ai', data?.error || 'The AI is resting. Try again in a bit.');
  }
  return data;
}

/** Quick connectivity test against the local .env Gemini key. */
export async function pingLocalAi() {
  return invokeLocalAI({ mode: 'ping' });
}

export function buildSummaryContext({ repo, languages, readme, paths, manifests }) {
  const sorted = [...paths].sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  return {
    description: repo.description || '',
    defaultBranch: repo.default_branch,
    stars: repo.stargazers_count,
    languages: Object.keys(languages || {}).slice(0, 10),
    readme: (readme || '').slice(0, README_MAX),
    totalFiles: paths.length,
    paths: sorted.slice(0, PATHS_MAX),
    manifests,
  };
}

/** Parse either the new structured JSON summary or legacy plain-text paragraphs. */
export function parseSummary(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  const trimmed = String(raw).trim();
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj && (obj.summary || obj.architecture)) return obj;
    } catch { /* fall back to plain text */ }
  }
  return { paragraphs: trimmed.split(/\n{2,}/) };
}

async function invokeAI(body) {
  // In local dev, allow direct server-side Gemini via .env when Supabase isn't configured or signed in.
  if (import.meta.env.DEV) {
    const local = await getLocalAiStatus();
    if (local.configured) {
      if (!supabase) return invokeLocalAI(body);
      const { data: sessionData } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      if (!sessionData?.session) return invokeLocalAI(body);
      // Signed in with Supabase: try edge function first, fall back to local .env key if edge function isn't deployed.
      const { data, error } = await supabase.functions.invoke('summarize-repo', { body });
      if (!error) return data;
      return invokeLocalAI(body);
    }
  }

  if (!supabase) throw new AppError('config', 'AI is not configured yet. Add GEMINI_API_KEY to .env or connect Supabase.');
  const { data, error } = await supabase.functions.invoke('summarize-repo', { body });
  if (error) {
    let msg = 'The AI is resting. Try again in a bit.';
    try {
      const parsed = await error.context?.json?.();
      if (parsed?.error) msg = parsed.error;
    } catch { /* keep default */ }
    throw new AppError('ai', msg);
  }
  return data;
}

/** Whole-repo summary. Returns { summary, cached }. */
export async function summarizeRepo({ owner, name, commitSha, context }) {
  return invokeAI({ mode: 'summary', owner, name, commitSha, context });
}

/** Guided tour of 5-7 key files. Returns { intro, stops: [{ path, title, role, explanation }] }. */
export async function generateTour({ owner, name, commitSha, context }) {
  return invokeAI({ mode: 'tour', owner, name, commitSha, context });
}

/** Ask a question about one open file. Returns { answer }. */
export async function askAboutFile({ owner, name, commitSha, path, content, question, repoPaths, history, selection }) {
  // number the lines so the model can point at exact places ([[path:12-18]])
  const numbered = (content || '').split('\n').map((l, i) => `${i + 1}| ${l}`).join('\n');
  const q = selection ? `The user selected lines ${selection.start}-${selection.end}:\n${(selection.text || '').slice(0, 600)}\n\nTheir question: ${question}` : question;
  return invokeAI({
    mode: 'ask-file',
    owner,
    name,
    commitSha,
    path,
    content: numbered.slice(0, 18000),
    question: q.slice(0, 1400),
    repoPaths: (repoPaths || []).slice(0, 250),
    history: (history || []).slice(-6),
  });
}

/** Ask the whole repo a question. Returns { intro, stops: [{ path, title, role, explanation }] } in reading order. */
export async function askRepoFlow({ owner, name, commitSha, question, candidates }) {
  return invokeAI({ mode: 'ask-repo', owner, name, commitSha, question: (question || '').slice(0, 300), candidates: (candidates || []).slice(0, 10) });
}

/**
 * Head-to-head verdict for two scanned repos.
 * sides: [aiContextA, aiContextB]; metrics: { a: {...numbers}, b: {...numbers} }.
 * Returns { verdict: { verdict, pickA, pickB, dimensions, differences, migration } }.
 */
export async function compareRepos({ a, b, sides, metrics }) {
  return invokeAI({
    mode: 'compare',
    owner: a.owner,
    name: a.name,
    commitSha: a.commitSha,
    b: { owner: b.owner, name: b.name, commitSha: b.commitSha },
    sides,
    metrics,
  });
}

/** Follow-up question about a comparison. brief is a plain-text digest of both sides + verdict. Returns { answer }. */
export async function askComparison({ a, b, brief, question, history }) {
  return invokeAI({
    mode: 'ask-compare',
    owner: a.owner,
    name: a.name,
    commitSha: a.commitSha,
    a: a.fullName,
    bName: b.fullName,
    brief: (brief || '').slice(0, 6000),
    question: (question || '').slice(0, 600),
    history: (history || []).slice(-6),
  });
}

/* ==========================================================================
 * Demo / local preview helpers so /demo works end-to-end without Supabase keys.
 * ========================================================================== */

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function pickExisting(paths, candidates) {
  const set = new Set(paths);
  return candidates.filter((c) => set.has(c));
}

export async function demoSummarizeRepo({ repo, languages, paths }) {
  await wait(450);
  const topLangs = Object.keys(languages || {}).slice(0, 3).join(', ') || 'TypeScript';
  const picks = pickExisting(paths, [
    'package.json',
    'src/index.ts',
    'src/vanilla.ts',
    'src/react.ts',
    'src/App.jsx',
    'src/main.jsx',
    'README.md',
  ]).slice(0, 4);

  const reasons = {
    'package.json': 'Scripts, dependencies, and entry points for the whole package.',
    'src/index.ts': 'Main public entry point that re-exports the core API.',
    'src/vanilla.ts': 'Framework-agnostic store engine (createStore, setState, subscribe).',
    'src/react.ts': 'React hook bindings (useStore / create) built on useSyncExternalStore.',
    'src/App.jsx': 'Top-level application routes and page layout.',
    'src/main.jsx': 'Application bootstrap and root DOM mount.',
    'README.md': 'Quickstart guide, examples, and API overview.',
  };

  return {
    cached: true,
    demoPreview: true,
    summary: JSON.stringify({
      summary: `${repo.full_name} is ${repo.description || 'an open-source repository'}. It keeps a compact, modular codebase (${paths.length} files) focused on developer ergonomics and minimal boilerplate.`,
      architecture: `Written primarily in ${topLangs}, the codebase separates core logic inside src/ from tests, build configuration, and docs so each layer stays small and easy to trace.`,
      startHere: picks.map((p) => ({ path: p, reason: reasons[p] || 'Key starting file in this repository.' })),
    }),
  };
}

export async function demoGenerateTour({ repo, paths }) {
  await wait(500);
  const catalog = [
    {
      path: 'package.json',
      title: 'Project Blueprint',
      role: 'Config',
      explanation: 'Start here to see the package exports, build scripts, and peer dependencies. Notice how minimal the runtime dependency footprint is.',
    },
    {
      path: 'src/vanilla.ts',
      title: 'Core Store Engine',
      role: 'Core',
      explanation: 'This file implements the entire framework-agnostic store: state storage, listeners, setState, and subscribe. Everything else builds on top of it.',
    },
    {
      path: 'src/react.ts',
      title: 'React Hook Bridge',
      role: 'Bindings',
      explanation: 'Connects the vanilla store to React using useSyncExternalStore so components only re-render when their selected slice changes.',
    },
    {
      path: 'src/index.ts',
      title: 'Public Entry Point',
      role: 'Entry',
      explanation: 'Re-exports the public API surface that consumers import from the package root. Clean separation keeps internals private.',
    },
    {
      path: 'src/middleware/persist.ts',
      title: 'Persist Middleware',
      role: 'Middleware',
      explanation: 'Shows how middleware wraps the store creator to sync state with localStorage or custom storage backends.',
    },
    {
      path: 'src/middleware/devtools.ts',
      title: 'DevTools Integration',
      role: 'Middleware',
      explanation: 'Hooks state updates into Redux DevTools so you can inspect actions and time-travel debug stores.',
    },
  ];

  const set = new Set(paths);
  let stops = catalog.filter((s) => set.has(s.path));

  // Fallback for any other repo if demo repo ever changes
  if (stops.length < 3) {
    const interesting = paths
      .filter((p) => /\.(jsx?|tsx?|py|go|rs|json|md)$/i.test(p) && !p.includes('test'))
      .slice(0, 5);
    stops = interesting.map((p, i) => ({
      path: p,
      title: p.split('/').pop(),
      role: i === 0 ? 'Entry' : 'Module',
      explanation: `Stop ${i + 1} in ${repo.name}. Open this file to see how it connects to the surrounding modules.`,
    }));
  }

  return {
    demoPreview: true,
    intro: `A ${stops.length}-stop walkthrough of ${repo.full_name}, from blueprint to core engine and middleware.`,
    stops,
  };
}

/** Lightweight static code inspection for /demo so clicking any file + asking AI feels genuinely useful. */
export async function demoAskAboutFile({ path, content, question, repoPaths, selection }) {
  await wait(450);
  if (selection?.text) {
    const snip = selection.text;
    const fileName = path.split('/').pop();
    const kws = new Set(['if', 'for', 'while', 'switch', 'return', 'function', 'catch', 'import', 'export', 'typeof', 'await']);
    const calls = [...new Set([...snip.matchAll(/([A-Za-z_$][\w$]*)\s*\(/g)].map((m) => m[1]).filter((c) => !kws.has(c)))].slice(0, 4);
    const decls = [...new Set([...snip.matchAll(/(?:const|let|var|function|class|type|interface)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]))].slice(0, 4);
    let kind = 'a block of logic';
    if (/<[A-Za-z][^>]*>|return\s*\(/.test(snip)) kind = 'markup that renders part of the UI';
    else if (/fetch\(|axios|\.from\(|\.get\(|\.post\(/.test(snip)) kind = 'a call out to an API or database';
    else if (/import|export/.test(snip)) kind = 'imports or exports that wire this file to others';
    else if (/if|else|switch|\?.+:/.test(snip)) kind = 'conditional logic that picks between paths';
    else if (/\.map\(|\.filter\(|\.reduce\(|for|while/.test(snip)) kind = 'a loop or transform over a list';
    const bits = [`[[${path}:${selection.start}-${selection.end}]] in \`${fileName}\` is ${kind}.`];
    if (decls.length) bits.push(`It declares ${decls.map((d) => `\`${d}\``).join(', ')}.`);
    if (calls.length) bits.push(`It calls ${calls.map((c) => `\`${c}()\``).join(', ')}.`);
    bits.push('(Demo preview: sign in for a full AI explanation of any selection.)');
    return { answer: bits.join(' ') };
  }
  const text = content || '';
  const lines = text.split('\n');
  const q = question.toLowerCase();

  // Extract imports, exports, and top-level declarations
  const imports = [...text.matchAll(/import\s+(?:[\s\S]*?from\s+)?['"]([^'"]+)['"]/g)].map((m) => m[1]);
  const exportsList = [
    ...[...text.matchAll(/export\s+(?:default\s+)?(?:async\s+)?(?:function|const|let|class|type|interface)\s+([A-Za-z0-9_]+)/g)].map((m) => m[1]),
  ];
  const uniqueExports = [...new Set(exportsList)].slice(0, 8);
  const uniqueImports = [...new Set(imports)].slice(0, 8);

  // Resolve relative imports to real repoPaths for clickable [[chips]]
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
  const pathSet = new Set(repoPaths || []);
  const linkedImports = uniqueImports
    .filter((imp) => imp.startsWith('.'))
    .map((imp) => {
      const parts = (dir ? `${dir}/${imp}` : imp).split('/');
      const norm = [];
      for (const s of parts) {
        if (!s || s === '.') continue;
        if (s === '..') norm.pop();
        else norm.push(s);
      }
      const base = norm.join('/').replace(/\.js$/, '');
      for (const ext of ['', '.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.js']) {
        if (pathSet.has(base + ext)) return `[[${base + ext}]]`;
      }
      return `\`${imp}\``;
    });

  const extImports = uniqueImports.filter((imp) => !imp.startsWith('.')).map((i) => `\`${i}\``);
  const fileName = path.split('/').pop();

  if (q.includes('depend') || q.includes('import') || q.includes('connect')) {
    const localStr = linkedImports.length ? `Local modules: ${linkedImports.join(', ')}.` : 'It has no relative local imports (it stands on its own).';
    const extStr = extImports.length ? `External packages: ${extImports.join(', ')}.` : '';
    const expStr = uniqueExports.length ? `It exports ${uniqueExports.map((e) => `\`${e}\``).join(', ')} for other files to consume.` : '';
    return {
      demoPreview: true,
      answer: `**Dependencies for ${fileName}** (${lines.length} lines):\n\n${localStr} ${extStr}\n\n${expStr}`.trim(),
    };
  }

  if (q.includes('bug') || q.includes('issue') || q.includes('edge') || q.includes('risk')) {
    const notes = [];
    if (text.includes('any')) notes.push('Contains explicit `any` types — worth double-checking type safety if you refactor.');
    if (text.includes('TODO') || text.includes('FIXME')) notes.push('Has inline `TODO`/`FIXME` comments left by maintainers.');
    if (text.includes('try {') || text.includes('catch')) notes.push('Includes `try/catch` error handling — verify silent catches don’t hide failures.');
    if (lines.length > 250) notes.push(`At ${lines.length} lines, it’s one of the denser files here — splitting helpers could help readability.`);
    if (!notes.length) notes.push(`Clean and compact (${lines.length} lines) with no obvious red flags. Sign in to run a deep Gemini review on this file.`);
    return {
      demoPreview: true,
      answer: `**Quick scan of ${fileName}:**\n\n${notes.map((n) => `• ${n}`).join('\n')}`,
    };
  }

  if (q.includes('walk') || q.includes('how') || q.includes('work')) {
    const steps = [];
    if (uniqueImports.length) steps.push(`1. Pulls in ${linkedImports.length ? linkedImports.join(', ') : `${uniqueImports.length} dependencies`}.`);
    if (uniqueExports.length) steps.push(`2. Defines and exposes ${uniqueExports.slice(0, 5).map((e) => `\`${e}\``).join(', ')}.`);
    else steps.push(`2. Runs ${lines.length} lines of configuration/module code.`);
    if (text.includes('useSyncExternalStore') || text.includes('useEffect') || text.includes('useState')) {
      steps.push('3. Uses React hooks to bind state and lifecycle updates cleanly to the UI.');
    } else if (text.includes('subscribe') || text.includes('listeners')) {
      steps.push('3. Manages a listener set so subscribers are notified whenever state changes.');
    }
    return {
      demoPreview: true,
      answer: `**How ${fileName} works:**\n\n${steps.join('\n')}\n\n*(Demo preview — sign in for full Gemini explanations of any line or function.)*`,
    };
  }

  // Default: "What is this file's job?"
  let roleDesc = `is a ${lines.length}-line module inside \`${dir || 'the repo root'}\``;
  if (fileName === 'package.json') roleDesc = 'defines the package metadata, scripts, exports map, and dependencies for the whole project';
  else if (path.includes('middleware')) roleDesc = 'is a middleware layer that wraps the store to add extra behavior (like persistence or devtools)';
  else if (path.includes('vanilla')) roleDesc = 'implements the core framework-agnostic store engine (state, setState, getState, subscribe)';
  else if (path.includes('react')) roleDesc = 'bridges the core store into React hooks so components subscribe to state slices';
  else if (fileName.startsWith('index.')) roleDesc = 'acts as a barrel / entry point re-exporting this folder’s public API';
  else if (path.includes('test')) roleDesc = 'contains automated tests verifying the behavior and edge cases of the library';

  const expNote = uniqueExports.length
    ? `\n\nKey exports: ${uniqueExports.slice(0, 6).map((e) => `\`${e}\``).join(', ')}.`
    : '';
  const impNote = linkedImports.length
    ? `\n\nConnects directly to: ${linkedImports.slice(0, 4).join(', ')}.`
    : '';

  return {
    demoPreview: true,
    answer: `**${fileName}** ${roleDesc}.${expNote}${impNote}\n\n*(Demo preview — sign in to ask Gemini deep questions about any repo!)*`,
  };
}
