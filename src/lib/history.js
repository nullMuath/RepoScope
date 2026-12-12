/**
 * Loads a repo's commit timeline from GitHub.
 * Cost: one request per 100 commits + one per step. Long histories are sampled, and the number of steps
 * shrinks to fit whatever is left of the rate limit, so scrubbing never eats the last call.
 */
import { AppError } from '../services/errors';
import {
  getCommitsPage, getFileText, getForkPoint, getRateLimit, getTreeFiles, listBranches, readStoredHistory, storeHistory,
} from '../services/github';
import { buildGraph, pickGraphFiles } from './analyzer';
import { BOT_BRANCH_RE, buildTimeline, longestRun, mainlineOf, spread, stepAtDate } from './timeline';

const MAX_STEPS = 120;
const MAX_STEPS_BIG = 40;      // repos with thousands of files: each tree is heavy
const BIG_REPO_FILES = 4000;
const MAX_PAGES = 15;          // 1,500 commits read in full, anything longer is sampled
const MAX_OPEN_BRANCHES = 8;
const CONCURRENCY = 8;
const TREE_CONCURRENCY = 14;
const KEEP_CALLS = 8;          // calls left untouched for the rest of the app

const memory = new Map();

/** Run `fn` over items, a few at a time. Keeps going past single failures, stops on rate limits and aborts. */
async function pool(items, size, fn) {
  const out = new Array(items.length).fill(null);
  let i = 0, fatal = null;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length && !fatal) {
      const k = i++;
      try { out[k] = await fn(items[k], k); } catch (e) { if (e.name === 'AbortError' || e.kind === 'rate_limit') fatal = e; }
    }
  }));
  return { out, fatal };
}

const callsLeft = () => { const { remaining } = getRateLimit(); return remaining == null ? Infinity : Math.max(0, remaining - KEEP_CALLS); };

export async function loadHistory({ owner, name, branch, fileCount = 0, onProgress, signal }) {
  const key = `${owner}/${name}@${branch.commitSha}`;
  if (memory.has(key)) return memory.get(key);
  const stored = readStoredHistory(owner, name, branch.commitSha);
  if (stored?.steps?.length) { memory.set(key, stored); return stored; }

  const opts = { signal };
  onProgress?.({ stage: 'commits', done: 0, total: 1 });

  // 1. commits
  const first = await getCommitsPage(owner, name, branch.commitSha, 1, opts);
  const lastPage = first.lastPage || 1;
  const pageBudget = Math.max(1, Math.min(MAX_PAGES, 1 + Math.floor(callsLeft() / 4)));
  const sampled = lastPage > pageBudget;
  const pages = spread(lastPage, pageBudget).map((i) => i + 1).filter((p) => p !== 1);
  let done = 1;
  const rest = await pool(pages, 4, async (p) => {
    const r = await getCommitsPage(owner, name, branch.commitSha, p, opts);
    onProgress?.({ stage: 'commits', done: ++done, total: pages.length + 1 });
    return r.commits;
  });
  if (rest.fatal?.name === 'AbortError') throw rest.fatal;
  const pageLists = [first.commits, ...rest.out.filter(Boolean)];
  const commits = pageLists.flat();
  const complete = !sampled && rest.out.every(Boolean);
  const line = complete
    ? mainlineOf(commits, branch.commitSha)
    : pageLists.map((list, i) => (i === 0 ? mainlineOf(list, branch.commitSha) : longestRun(list))).reverse().flat();
  if (!line.length) throw new AppError('unknown', 'No commits found on this branch.');

  // 2. one file list per step
  const cap = fileCount > BIG_REPO_FILES ? MAX_STEPS_BIG : MAX_STEPS;
  const max = Math.min(cap, callsLeft());
  if (max < 2 && line.length > 1) throw new AppError('rate_limit', 'GitHub rate limit reached.', { resetAt: getRateLimit().resetAt });
  const chosen = spread(line.length, max).map((i) => line[i]);
  done = 0;
  onProgress?.({ stage: 'files', done, total: chosen.length });
  const trees = await pool(chosen, TREE_CONCURRENCY, async (c) => {
    const t = await getTreeFiles(owner, name, c.tree, opts);
    onProgress?.({ stage: 'files', done: ++done, total: chosen.length });
    return t;
  });
  if (trees.fatal?.name === 'AbortError') throw trees.fatal;
  if (trees.out.some((t) => t?.truncated)) throw new AppError('too_large', 'This repo is too big to replay its history.');
  const picked = chosen.map((c, i) => trees.out[i] && { ...c, files: trees.out[i].files }).filter(Boolean);
  if (!trees.out.at(-1) || (picked.length < 2 && line.length > 1)) throw trees.fatal || new AppError('network', 'Could not load the history. Try again.');

  const code = new Set(pickGraphFiles([...new Set(picked.flatMap((c) => c.files.map(([p]) => p)))]));
  const timeline = buildTimeline({ picked, line, commits, sampled: !complete, approxTotal: lastPage * 100, isCode: (p) => code.has(p) });

  // 3. branches that haven't been merged yet
  timeline.branches.push(...await openBranches({ owner, name, branch, commits, line, steps: timeline.steps, opts }));

  memory.set(key, timeline);
  if (!trees.fatal && picked.length === chosen.length) storeHistory(owner, name, branch.commitSha, timeline);
  return timeline;
}

async function openBranches({ owner, name, branch, commits, line, steps, opts }) {
  const room = Math.min(MAX_OPEN_BRANCHES, Math.floor(callsLeft() / 2));
  if (room < 1) return [];
  try {
    const known = new Set(commits.map((c) => c.sha));
    const list = (await listBranches(owner, name, opts))
      .filter((b) => b.name !== branch.name && !known.has(b.commit.sha) && !BOT_BRANCH_RE.test(b.name)).slice(0, room);
    const pos = new Map(line.map((c, i) => [c.sha, i + 1]));
    const { out } = await pool(list, 4, async (b) => {
      const f = await getForkPoint(owner, name, branch.commitSha, b.commit.sha, opts);
      const n = pos.get(f.sha);
      const from = n ? steps.findIndex((s) => s.n >= n) : stepAtDate(steps, f.date);
      return { name: b.name, title: '', pr: null, from: Math.max(0, from), to: steps.length - 1, commits: f.ahead, open: true };
    });
    return out.filter((b) => b?.commits > 0);
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    return []; // branches are a bonus: the timeline works without them
  }
}

/**
 * Works out the real import links at any step by reading the files as they were at that commit.
 * Each file version is downloaded once, so moving between steps only fetches what changed.
 */
export function createLinkReader({ owner, name, repo, branch, steps, headVersions }) {
  const texts = new Map(); // path:blob -> Promise<string | null>
  const read = (path, blob, sha, signal) => {
    const key = `${path}:${blob}`;
    if (!texts.has(key)) {
      const atHead = headVersions.get(path) === blob; // already downloaded for today's graph
      const p = getFileText(owner, name, atHead ? branch.commitSha : sha, path, { isPrivate: repo.private }).then((r) => r?.text ?? '');
      p.catch(() => texts.delete(key));
      texts.set(key, p);
    }
    if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
    return texts.get(key);
  };

  /** versions: Map path -> blob, already limited to files on the graph. Resolves to null if too much failed. */
  return async function linksAt(t, versions, signal) {
    const entries = [...versions];
    const contents = new Map();
    let failed = 0;
    const { fatal } = await pool(entries, CONCURRENCY, async ([path, blob]) => {
      try { contents.set(path, await read(path, blob, steps[t].sha, signal)); } catch (e) {
        if (e.name === 'AbortError') throw e;
        failed++;
      }
    });
    if (fatal) throw fatal;
    if (failed > entries.length * 0.1) return null;
    return buildGraph(entries.map(([p]) => p), contents);
  };
}
