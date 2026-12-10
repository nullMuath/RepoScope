// "Ask the repo": find the files a question is about and put them in reading order
// (where it starts, how it moves, where it ends up). Works offline from the import graph.

const STOP = new Set(('how what where which who why does do did is are was were the a an and or to of in on for it its this that these those from my me we you i get gets got go goes going '
  + 'show shows display displayed page pages component components file files work works used use uses using configured configure configuration handled handle handling flow happen happens '
  + 'between through into with by when there their them they can could should would will via then than about all any each every use make made makes set sets setup').split(' '));

// words that mean the same thing in code
const SYNONYMS = {
  password: ['password', 'passwd', 'pwd', 'secret', 'credential', 'auth', 'login', 'signin', 'token'],
  login: ['login', 'signin', 'auth', 'session', 'credential', 'user'],
  auth: ['auth', 'login', 'signin', 'session', 'token', 'user', 'jwt'],
  user: ['user', 'profile', 'account', 'session'],
  config: ['config', 'env', 'settings', 'options'],
  env: ['env', 'config', 'secret', 'settings'],
  state: ['state', 'store', 'reducer', 'context', 'atom'],
  store: ['store', 'state', 'reducer', 'context'],
  api: ['api', 'fetch', 'request', 'client', 'endpoint', 'http'],
  database: ['database', 'db', 'supabase', 'sql', 'query', 'model', 'schema'],
  data: ['data', 'api', 'fetch', 'db', 'store'],
  route: ['route', 'router', 'routes', 'navigate', 'link', 'page'],
  style: ['style', 'styles', 'css', 'theme'],
  start: ['main', 'index', 'app', 'entry', 'bootstrap', 'init'],
  startup: ['main', 'index', 'app', 'entry', 'bootstrap', 'init'],
  error: ['error', 'catch', 'throw', 'exception'],
  test: ['test', 'spec'],
  link: ['link', 'href', 'url', 'navigate'],
  launch: ['launch', 'open', 'start', 'run'],
};

const stem = (w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

export function flowTerms(question) {
  const words = String(question || '').toLowerCase().match(/[a-z][a-z0-9_]{1,}/g) || [];
  const base = [...new Set(words.filter((w) => !STOP.has(w)).map(stem))];
  const expanded = new Set();
  base.forEach((w) => { (SYNONYMS[w] || [w]).forEach((x) => expanded.add(x)); expanded.add(w); });
  return { base, all: [...expanded] };
}

const roleOf = (n) => {
  const p = n.path.toLowerCase();
  if (n.isTest) return 'Test';
  if (/(^|\/)\.env|(^|\/)(config|settings)|\.config\./.test(p)) return 'Config';
  if (/(^|\/)(pages?|views?|screens?|routes?|components?|ui|controllers?|widgets?|activities|fragments)(\/|$)|\.(jsx|tsx|vue|svelte|astro|fxml|xaml|razor|cshtml|erb|hbs|pug|twig)$/.test(p)) return 'UI';
  if (/(context|store|state|reducer|atom|hooks?)/.test(p)) return 'State';
  if (/(api|client|service|supabase|db|database|fetch|model|server)/.test(p)) return 'Data';
  if (n.isEntry) return 'Entry';
  return 'Logic';
};
const RANK = { Config: 0, Data: 1, Logic: 2, State: 3, Entry: 4, UI: 5, Test: 6 };

/** Score every file against the question. */
export function rankFiles(question, nodes) {
  const { base, all } = flowTerms(question);
  if (!all.length) return { base, all, ranked: [] };
  const baseSet = new Set(base);
  const ranked = nodes
    .filter((n) => !n.isTest && !/lock\.|\.lock$|package\.json$/i.test(n.path))
    .map((n) => {
      const path = n.path.toLowerCase();
      let score = 0;
      const hits = new Set();
      all.forEach((t) => {
        const w = baseSet.has(t) ? 1 : 0.6; // words the person typed count more than their synonyms
        if (path.includes(t)) { score += 4 * w; hits.add(t); }
        if (n.terms) {
          let c = 0;
          for (const tok of n.terms) { if (tok.includes(t)) { c += 1; if (c >= 5) break; } }
          if (c) { score += c * w; hits.add(t); }
        }
      });
      return { node: n, score, hits: [...hits] };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
  return { base, all, ranked };
}

/** Pick up to `max` files and order them dependencies-first (source -> ... -> UI). */
export function orderFlow(ranked, nodes, max = 6) {
  const pick = ranked.slice(0, max).map((r) => r.node.path);
  const set = new Set(pick);
  // pull in the file that connects two picks, so the chain is not broken
  const byPath = new Map(nodes.map((n) => [n.path, n]));
  pick.slice().forEach((a) => {
    byPath.get(a)?.imports.forEach((mid) => {
      if (set.has(mid) || set.size >= max + 2) return;
      const m = byPath.get(mid);
      if (m && m.imports.some((x) => set.has(x)) && !m.isConfig) set.add(mid);
    });
  });
  const chosen = [...set].map((p) => byPath.get(p)).filter(Boolean);
  const scoreOf = new Map(ranked.map((r) => [r.node.path, r.score]));
  // Kahn, dependencies first
  const deps = new Map(chosen.map((n) => [n.path, new Set(n.imports.filter((x) => set.has(x)))]));
  const out = [];
  const left = new Set(chosen.map((n) => n.path));
  while (left.size) {
    let ready = [...left].filter((p) => [...deps.get(p)].every((d) => !left.has(d)));
    if (!ready.length) ready = [[...left].sort((a, b) => (scoreOf.get(b) || 0) - (scoreOf.get(a) || 0))[0]]; // cycle: break it
    ready.sort((a, b) => RANK[roleOf(byPath.get(a))] - RANK[roleOf(byPath.get(b))] || (scoreOf.get(b) || 0) - (scoreOf.get(a) || 0));
    const next = ready[0];
    out.push(next); left.delete(next);
  }
  return out.map((p) => byPath.get(p));
}

const ROLE_LINE = {
  Config: 'holds settings or secrets the rest of the app reads',
  Data: 'talks to a service or database',
  Logic: 'does the core work in between',
  State: 'keeps shared state other files read from',
  Entry: 'is an entry point that wires things together',
  UI: 'is what the user actually sees on screen',
  Test: 'is a test',
};

/** Offline flow: no AI, just keyword search + the import graph. Returns null when nothing matches. */
export function localFlow(question, nodes) {
  const { base, ranked } = rankFiles(question, nodes);
  if (!ranked.length) return null;
  const ordered = orderFlow(ranked, nodes);
  const hitMap = new Map(ranked.map((r) => [r.node.path, r.hits]));
  const inSet = new Set(ordered.map((n) => n.path));
  const stops = ordered.map((n) => {
    const role = roleOf(n);
    const hits = (hitMap.get(n.path) || []).filter((h) => base.includes(h)).slice(0, 3);
    const uses = n.imports.filter((x) => inSet.has(x)).map((x) => x.split('/').pop()).slice(0, 3);
    const usedBy = n.importedBy.filter((x) => inSet.has(x)).map((x) => x.split('/').pop()).slice(0, 3);
    const bits = [`${n.name} ${ROLE_LINE[role]}.`];
    if (hits.length) bits.push(`It deals with ${hits.map((h) => `“${h}”`).join(', ')}.`);
    if (usedBy.length) bits.push(`Passed on to ${usedBy.join(', ')}.`);
    else if (uses.length) bits.push(`Builds on ${uses.join(', ')}.`);
    return { path: n.path, title: n.name, role, explanation: bits.join(' ') };
  });
  return {
    kind: 'flow',
    question,
    intro: `Traced ${stops.length} file${stops.length > 1 ? 's' : ''} for this, from where it starts to where it ends up.`,
    stops,
  };
}
