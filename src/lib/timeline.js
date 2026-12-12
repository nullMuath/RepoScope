/**
 * Turns a commit list + one file tree per step into a timeline the graph can scrub through.
 * Pure functions only: the network side lives in lib/history.js.
 *
 * step: { sha, date, who, title, n, commits[], add[[path, blob]], mod[[path, blob]], del[path], ren[[from, to, blob]], total, feat }
 * branch: { name, title, pr, from, to, commits, open }   (from/to are step indexes)
 */

const BLOB_CHARS = 10; // enough to tell file versions apart, keeps the saved timeline small
const stemOf = (p) => p.slice(p.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '').toLowerCase();
const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1).toLowerCase();

export const titleOf = (message) => message.split('\n', 1)[0].trim().slice(0, 160) || '(no message)';

/** The branch's own line of commits, oldest first: start at the head and always follow the first parent. */
export function mainlineOf(commits, headSha) {
  const bySha = new Map(commits.map((c) => [c.sha, c]));
  const line = [];
  for (let c = bySha.get(headSha); c; c = bySha.get(c.parents[0])) line.push(c);
  return line.reverse();
}

/** Longest first-parent run inside one page of commits (used when a repo is too long to read every page). */
export function longestRun(commits) {
  const bySha = new Map(commits.map((c) => [c.sha, c]));
  const seen = new Set();
  let best = [];
  for (const start of commits) {
    if (seen.has(start.sha)) continue;
    const run = [];
    for (let c = bySha.get(start.sha); c && !seen.has(c.sha); c = bySha.get(c.parents[0])) { seen.add(c.sha); run.push(c); }
    if (run.length > best.length) best = run;
  }
  return best.reverse();
}

/** Up to `max` evenly spaced indexes over 0..n-1, always including both ends. */
export function spread(n, max) {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  if (max < 2) return [n - 1];
  const out = new Set();
  for (let i = 0; i < max; i++) out.add(Math.round((i * (n - 1)) / (max - 1)));
  return [...out].sort((a, b) => a - b);
}

/** What changed between two trees (Map path -> blob). Moves are matched by content first, then by file name. */
export function diffTrees(prev, next) {
  const add = [], mod = [];
  let del = [];
  for (const [p, blob] of next) {
    const before = prev.get(p);
    if (before === undefined) add.push([p, blob]);
    else if (before !== blob) mod.push([p, blob]);
  }
  for (const p of prev.keys()) if (!next.has(p)) del.push(p);

  const ren = [];
  let added = add;
  const match = (delKey, addKey) => {
    if (!del.length || !added.length) return;
    const group = (list, key) => {
      const m = new Map();
      for (const x of list) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
      return m;
    };
    const from = group(del, delKey), to = group(added, addKey);
    const goneFrom = new Set(), goneTo = new Set();
    for (const [k, olds] of from) {
      const news = to.get(k);
      if (!k || news?.length !== 1 || olds.length !== 1) continue; // only clear one-to-one matches
      ren.push([olds[0], news[0][0], news[0][1]]);
      goneFrom.add(olds[0]); goneTo.add(news[0][0]);
    }
    del = del.filter((p) => !goneFrom.has(p));
    added = added.filter(([p]) => !goneTo.has(p));
  };
  match((p) => `${prev.get(p)}/${baseOf(p)}`, ([p, b]) => `${b}/${baseOf(p)}`);
  match((p) => prev.get(p), ([, b]) => b);
  match(baseOf, ([p]) => baseOf(p));
  match(stemOf, ([p]) => stemOf(p));
  return { add: added, mod, del, ren };
}

const FEATURE_RE = /^(\W*\s*)?(feat(ure)?\b|add(ed|s|ing)?\b|introduc|implement|new\b|creat|launch|built?\b|build\b(?!\()|support|initial\b|init\b)/i;
const NOT_FEATURE_RE = /^(\W*\s*)?(chore|docs?|ci|test|style|refactor|fix|build|deps)\b\s*(\(.*?\))?!?:|\b(readme|typos?|lint|changelog|tests?|docs)\b/i;
const FEAT_PREFIX_RE = /^\W*feat(ure)?\b/i;
export const soundsLikeFeature = (title) => FEATURE_RE.test(title) && !NOT_FEATURE_RE.test(title);

/** Automated branches nobody needs to see on a timeline. */
export const BOT_BRANCH_RE = /^(dependabot|renovate|snyk|gh-pages|changeset-release|all-contributors|pre-commit-ci)/i;
/** Names that say nothing (a fork's own main, GitHub's patch-1): the pull request title is better. */
const VAGUE_BRANCH_RE = /^(main|master|develop|dev|trunk|patch-\d+)$/i;

/** Pull a branch name out of a merge commit, or null when it is only a sync ("Merge branch 'main' of ..."). */
export function parseMerge(message) {
  const title = titleOf(message);
  const body = message.split('\n').slice(1).map((l) => l.trim()).find(Boolean) || '';
  let m = /^Merge pull request #(\d+) from (\S+)/i.exec(title);
  if (m) return { name: m[2].replace(/^[^/]+\//, ''), pr: +m[1], title: body.slice(0, 160) };
  m = /^Merge (?:remote-tracking )?branch(?:es)? '([^']+)'( of )?/i.exec(title);
  if (m) {
    const name = m[1].replace(/^origin\//, '');
    if (m[2] || /^(main|master|develop|trunk)$/i.test(name)) return null;
    return { name, pr: null, title: '' };
  }
  return { name: '', pr: null, title };
}

/**
 * Build the timeline.
 * - picked: the mainline commits that became steps, oldest first, each with `files` ([path, blob][])
 * - isCode: is this path source code? ("add X" only counts as a feature when it brought some)
 * - line: the full mainline (oldest first); commits: everything we read, for looking inside merges
 */
export function buildTimeline({ picked, line, commits, sampled = false, approxTotal, isCode = () => true }) {
  const posOf = new Map(line.map((c, i) => [c.sha, i]));
  const steps = [];
  let prev = new Map(), prevPos = -1;
  for (const c of picked) {
    const next = new Map(c.files.map(([p, b]) => [p, b.slice(0, BLOB_CHARS)]));
    const pos = posOf.get(c.sha);
    const inside = line.slice(prevPos + 1, pos + 1);
    const change = diffTrees(prev, next);
    const title = (m) => { const mg = /^Merge /i.test(m) ? parseMerge(m) : null; return mg?.title || titleOf(m); };
    const addsCode = change.add.some(([p]) => isCode(p));
    const feat = steps.length === 0 ? null
      : inside.map((x) => title(x.message)).filter((x) => soundsLikeFeature(x) && (addsCode || FEAT_PREFIX_RE.test(x))).at(-1) || null;
    steps.push({
      sha: c.sha, date: c.date, who: c.who, title: title(c.message), n: pos + 1,
      commits: inside.slice(-13, -1).reverse().map((x) => [x.sha.slice(0, 7), title(x.message)]),
      more: Math.max(0, inside.length - 13),
      ...change, total: next.size, feat,
    });
    prev = next; prevPos = pos;
  }

  const ends = picked.map((c) => posOf.get(c.sha));
  const stepOfPos = (pos) => { const i = ends.findIndex((e) => e >= pos); return i < 0 ? steps.length - 1 : i; };
  return { steps, branches: mergedBranches({ line, commits, posOf, stepOfPos, steps }), commitCount: sampled ? approxTotal : line.length, sampled };
}

/** Step that was current at a given date. */
export function stepAtDate(steps, date) {
  let i = 0;
  while (i + 1 < steps.length && steps[i + 1].date <= date) i++;
  return i;
}

function mergedBranches({ line, commits, posOf, stepOfPos, steps }) {
  const bySha = new Map(commits.map((c) => [c.sha, c]));
  const out = [];
  for (const c of line) {
    if (c.parents.length < 2) continue;
    const info = parseMerge(c.message);
    if (!info || BOT_BRANCH_RE.test(info.name)) continue;
    const named = info.name && !(VAGUE_BRANCH_RE.test(info.name) && info.title);
    const own = [];
    const seen = new Set();
    const queue = c.parents.slice(1);
    let fork = -1;
    while (queue.length) {
      const sha = queue.pop();
      if (seen.has(sha)) continue;
      seen.add(sha);
      if (posOf.has(sha)) { fork = Math.max(fork, posOf.get(sha)); continue; }
      const x = bySha.get(sha);
      if (!x) continue;
      own.push(x);
      queue.push(...x.parents);
    }
    if (!own.length) continue;
    const to = stepOfPos(posOf.get(c.sha));
    const oldest = own.reduce((a, x) => (x.date < a ? x.date : a), own[0].date);
    const from = fork >= 0 ? stepOfPos(fork) : stepAtDate(steps, oldest);
    out.push({
      name: named ? info.name : info.title || `branch ${c.parents[1].slice(0, 7)}`, title: named ? info.title : '', pr: info.pr,
      from: Math.min(from, to), to, commits: own.length, who: own[0].who, open: false,
    });
  }
  return out;
}

/** Per-file life story: when it existed, when it changed, and what it was moved from/to. */
export function lifetimes(steps) {
  const files = new Map();
  const get = (p) => { if (!files.has(p)) files.set(p, { path: p, spans: [], touched: [], movedTo: null, movedFrom: null }); return files.get(p); };
  const open = (p, t) => get(p).spans.push([t, Infinity]);
  const close = (p, t) => { const s = get(p).spans.at(-1); if (s) s[1] = t; };
  steps.forEach((s, t) => {
    for (const [from, to] of s.ren) { close(from, t); get(from).movedTo = to; open(to, t); get(to).movedFrom = from; }
    for (const p of s.del) close(p, t);
    for (const [p] of s.add) open(p, t);
    for (const [p] of s.mod) get(p).touched.push(t);
  });
  return files;
}

/** How many commits a step stands for (1 unless the history was too long to show every commit). */
export const stepSize = (steps, t) => (t === 0 ? 1 : steps[t].n - steps[t - 1].n);

export const aliveAt = (life, t) => life.spans.some(([a, b]) => a <= t && t < b);

/** File versions (path -> blob) as of step t. */
export function versionsAt(steps, t) {
  const m = new Map();
  for (let i = 0; i <= t; i++) {
    const s = steps[i];
    for (const p of s.del) m.delete(p);
    for (const [from] of s.ren) m.delete(from);
    for (const [, to, b] of s.ren) m.set(to, b);
    for (const [p, b] of s.add) m.set(p, b);
    for (const [p, b] of s.mod) m.set(p, b);
  }
  return m;
}

/** The moments worth jumping to, oldest first. `onGraph` limits deletions to files the graph can show. */
export function milestones({ steps, branches }, onGraph) {
  const out = [];
  steps.forEach((s, t) => {
    if (t === 0) { out.push({ t, kind: 'start', text: s.title }); return; }
    if (s.feat && !branches.some((b) => !b.open && b.to === t && b.title === s.feat)) out.push({ t, kind: 'feat', text: s.feat, count: s.add.length });
    const gone = s.del.filter(onGraph);
    if (gone.length) out.push({ t, kind: 'del', text: gone.length === 1 ? gone[0].split('/').pop() : `${gone.length} files deleted`, count: gone.length });
  });
  for (const b of branches) {
    out.push({ t: b.open ? b.from : b.to, kind: 'br', text: b.name, sub: b.open ? `open, ${b.commits} ahead` : b.title || `${b.commits} commit${b.commits === 1 ? '' : 's'} merged`, open: b.open });
  }
  return out.sort((a, b) => a.t - b.t);
}
